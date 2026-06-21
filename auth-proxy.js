#!/usr/bin/env node
/**
 * HTTP Basic Auth Proxy for Hermes Web UI
 * 在 BFF 前加一层密码保护，防止公网未授权访问
 */

const http = require('http');
const https = require('https');
const crypto = require('crypto');

// ==================== 配置 ====================
const LISTEN_PORT = parseInt(process.env.PROXY_PORT || '7860', 10);
const BFF_PORT = parseInt(process.env.BFF_PORT || '7861', 10);
const BFF_HOST = process.env.BFF_HOST || '127.0.0.1';

// 用户名和密码从环境变量读取
const AUTH_USERNAME = process.env.AUTH_USERNAME || 'admin';
const AUTH_PASSWORD = process.env.AUTH_PASSWORD || process.env.AUTH_TOKEN || '';

// 如果没有设置密码，打印警告并跳过认证
const AUTH_ENABLED = !!AUTH_PASSWORD;

if (!AUTH_ENABLED) {
    console.warn('[auth-proxy] ⚠️  AUTH_PASSWORD 或 AUTH_TOKEN 未设置！代理将不启用认证（等同于直接暴露）。');
    console.warn('[auth-proxy] ⚠️  请设置 AUTH_USERNAME 和 AUTH_PASSWORD 环境变量。');
}

// ==================== 辅助函数 ====================
function decodeBasicAuth(authHeader) {
    if (!authHeader || !authHeader.startsWith('Basic ')) return null;
    try {
        const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf-8');
        const colonIndex = decoded.indexOf(':');
        if (colonIndex === -1) return null;
        return {
            username: decoded.slice(0, colonIndex),
            password: decoded.slice(colonIndex + 1),
        };
    } catch {
        return null;
    }
}

function sendAuthRequired(res) {
    res.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Hermes Agent", charset="UTF-8"',
        'Content-Type': 'text/html; charset=utf-8',
    });
    res.end(`<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>🔒 需要登录</title>
<style>
  body { font-family: -apple-system, sans-serif; display:flex; justify-content:center; align-items:center; height:100vh; margin:0; background:#f5f5f5; }
  .box { background:white; padding:40px; border-radius:12px; box-shadow:0 2px 20px rgba(0,0,0,0.1); text-align:center; max-width:400px; }
  h1 { margin:0 0 16px; font-size:24px; }
  p { color:#666; margin:0; }
</style></head>
<body>
  <div class="box">
    <h1>🔒 需要登录</h1>
    <p>请输入用户名和密码访问 Hermes Agent。</p>
  </div>
</body>
</html>`);
}

// ==================== 代理服务器 ====================
const server = http.createServer((clientReq, clientRes) => {
    // ===== 健康检查端点（不要求认证） =====
    if (clientReq.url === '/health') {
        // 直接转发给 BFF 的 health
        const opts = {
            hostname: BFF_HOST,
            port: BFF_PORT,
            path: '/health',
            method: 'GET',
        };
        const bffReq = http.request(opts, (bffRes) => {
            clientRes.writeHead(bffRes.statusCode, bffRes.headers);
            bffRes.pipe(clientRes);
        });
        bffReq.on('error', () => {
            clientRes.writeHead(200, { 'Content-Type': 'application/json' });
            clientRes.end(JSON.stringify({ status: 'ok', note: 'auth-proxy' }));
        });
        bffReq.end();
        return;
    }

    // ===== 认证检查 =====
    if (AUTH_ENABLED) {
        const auth = decodeBasicAuth(clientReq.headers['authorization']);
        if (!auth || auth.username !== AUTH_USERNAME || auth.password !== AUTH_PASSWORD) {
            sendAuthRequired(clientRes);
            return;
        }
    }

    // ===== 转发请求到 BFF =====
    const opts = {
        hostname: BFF_HOST,
        port: BFF_PORT,
        path: clientReq.url,
        method: clientReq.method,
        headers: { ...clientReq.headers },
    };
    // 移除 proxy 相关的 hop-by-hop headers
    delete opts.headers['proxy-connection'];
    delete opts.headers['proxy-authorization'];
    // 移除 auth header 避免传到下游（可选，保留也没事）
    // delete opts.headers['authorization'];

    const bffReq = http.request(opts, (bffRes) => {
        clientRes.writeHead(bffRes.statusCode, bffRes.headers);
        bffRes.pipe(clientRes);
    });

    bffReq.on('error', (err) => {
        console.error(`[auth-proxy] BFF 转发错误: ${err.message}`);
        if (!clientRes.headersSent) {
            clientRes.writeHead(502, { 'Content-Type': 'text/plain' });
            clientRes.end('Bad Gateway - BFF unreachable');
        }
    });

    clientReq.pipe(bffReq);
});

// ==================== 启动 ====================
server.listen(LISTEN_PORT, '0.0.0.0', () => {
    if (AUTH_ENABLED) {
        console.log(`[auth-proxy] 🔒 HTTP Basic Auth 已启用 (用户名: ${AUTH_USERNAME})`);
        console.log(`[auth-proxy] 🚀 代理监听 0.0.0.0:${LISTEN_PORT} → BFF ${BFF_HOST}:${BFF_PORT}`);
    } else {
        console.log(`[auth-proxy] ⚠️  AUTH 未启用，直接转发 0.0.0.0:${LISTEN_PORT} → ${BFF_HOST}:${BFF_PORT}`);
    }
});

// 优雅退出
process.on('SIGTERM', () => {
    console.log('[auth-proxy] 收到 SIGTERM，关闭中...');
    server.close(() => process.exit(0));
});
process.on('SIGINT', () => {
    console.log('[auth-proxy] 收到 SIGINT，关闭中...');
    server.close(() => process.exit(0));
});
