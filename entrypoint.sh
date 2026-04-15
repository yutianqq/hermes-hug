#!/bin/bash
# Entrypoint script for Hermes Agent on Hugging Face Spaces

set -e

echo "🚀 Hermes Agent v0.9.0 - Hugging Face Spaces"
echo "=============================================="

# 检查必要的环境变量
if [ -z "$HF_DATASET_REPO" ]; then
    echo "⚠️  警告: HF_DATASET_REPO 未设置，数据将不会持久化到 Dataset"
    echo "   设置方式: export HF_DATASET_REPO=your-username/hermes-data"
fi

# 创建必要的目录
echo "📁 初始化目录结构..."
mkdir -p /data/.hermes/{cron,sessions,logs,memories,skills,pairing,hooks,image_cache,audio_cache,whatsapp/session}
mkdir -p /app/logs

# 从 Dataset 恢复数据（如果配置了）
if [ -n "$HF_DATASET_REPO" ]; then
    echo "📥 从 Dataset 恢复数据..."
    python -m src.data_sync restore || {
        echo "⚠️  数据恢复失败，使用空配置启动"
        echo "   首次运行时会创建新的配置文件"
    }
fi

# 设置同步间隔（默认5分钟）
SYNC_INTERVAL=${SYNC_INTERVAL:-300}
echo "🔄 数据同步间隔: ${SYNC_INTERVAL}秒"

# 启动后台数据同步服务（守护进程模式）
echo "🔄 启动数据同步服务..."
python -m src.data_sync daemon &
SYNC_PID=$!
echo "   同步服务 PID: $SYNC_PID"

# 启动消息网关（如果配置了平台）
echo "📡 检查并启动消息网关..."
if [ -n "$TELEGRAM_BOT_TOKEN" ] || [ -n "$DISCORD_BOT_TOKEN" ]; then
    echo "   检测到 Gateway 配置，启动网关..."
    # 使用 'run' 而不是 'start'，因为容器中没有 systemd
    hermes gateway run &
    GATEWAY_PID=$!
    echo "   网关服务 PID: $GATEWAY_PID"
    sleep 3
    # 检查网关进程是否还在运行
    if kill -0 $GATEWAY_PID 2>/dev/null; then
        echo "   ✅ 网关启动成功"
    else
        echo "   ⚠️ 网关可能启动失败，请检查配置"
    fi
else
    echo "   未检测到 Gateway 配置（缺少 TELEGRAM_BOT_TOKEN 或 DISCORD_BOT_TOKEN）"
    echo "   跳过网关启动，仅运行 Web Dashboard"
fi

# 注册优雅关闭处理函数
cleanup() {
    echo ""
    echo "🛑 收到关闭信号，执行清理..."
    
    # 停止数据同步服务
    if kill -0 $SYNC_PID 2>/dev/null; then
        echo "   停止数据同步服务..."
        kill $SYNC_PID 2>/dev/null || true
        wait $SYNC_PID 2>/dev/null || true
    fi
    
    # 执行最终备份
    if [ -n "$HF_DATASET_REPO" ]; then
        echo "   执行最终数据备份..."
        python -m src.data_sync backup --force || echo "   备份失败"
    fi
    
    echo "👋 再见！"
    exit 0
}

trap cleanup SIGTERM SIGINT

echo ""
echo "🌐 启动 Hermes Web Dashboard..."
echo "   访问地址: http://localhost:7860"
echo "   健康检查: http://localhost:7860/health"
echo ""

# 启动 Hermes Web Dashboard
# 注意： Hermes v0.9.0 使用 'dashboard' 命令而非 'web' 命令
exec hermes dashboard --host 0.0.0.0 --port 7860 --no-open
