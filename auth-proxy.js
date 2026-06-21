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

// ==================== Session Token (避免反复弹窗) ====================
// 用户登录成功后生成 session token，后续请求携带此 token 即可免认证
// 解决 HTTP Basic Auth 浏览器弹窗反复出现的问题
const sessionTokens = new Map(); // token → { username, expires }
const SESSION_TTL = 24 * 60 * 60 * 1000; // 24 小时

// 定期清理过期 session
setInterval(() => {
    const now = Date.now();
    for (const [token, data] of sessionTokens) {
        if (data.expires < now) sessionTokens.delete(token);
    }
}, 60 * 60 * 1000); // 每小时清理一次

function createSessionToken(username) {
    const token = crypto.randomBytes(32).toString('hex');
    sessionTokens.set(token, {
        username,
        expires: Date.now() + SESSION_TTL,
    });
    return token;
}

function validateSessionToken(token) {
    const data = sessionTokens.get(token);
    if (!data) return false;
    if (data.expires < Date.now()) {
        sessionTokens.delete(token);
        return false;
    }
    // 续期
    data.expires = Date.now() + SESSION_TTL;
    return true;
}

// ==================== 代理服务器 ====================
const server = http.createServer((clientReq, clientRes) => {
    const url = clientReq.url || '/';
    const parsedUrl = new URL(url, `http://${clientReq.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    // ===== 登录 API =====
    if (pathname === '/api/auth/login' && clientReq.method === 'POST') {
        let body = '';
        clientReq.on('data', chunk => body += chunk);
        clientReq.on('end', () => {
            try {
                const { username, password } = JSON.parse(body);
                if (AUTH_ENABLED && username === AUTH_USERNAME && password === AUTH_PASSWORD) {
                    const token = createSessionToken(username);
                    clientRes.writeHead(200, {
                        'Content-Type': 'application/json',
                        'Set-Cookie': `hermes_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL / 1000}`,
                    });
                    clientRes.end(JSON.stringify({ success: true, token }));
                } else {
                    clientRes.writeHead(401, { 'Content-Type': 'application/json' });
                    clientRes.end(JSON.stringify({ success: false, message: '用户名或密码错误' }));
                }
            } catch {
                clientRes.writeHead(400, { 'Content-Type': 'application/json' });
                clientRes.end(JSON.stringify({ success: false, message: '请求格式错误' }));
            }
        });
        return;
    }

    // ===== 验证 Session Token =====
    if (pathname === '/api/auth/verify' && clientReq.method === 'GET') {
        const token = parsedUrl.searchParams.get('token') || '';
        if (validateSessionToken(token)) {
            clientRes.writeHead(200, { 'Content-Type': 'application/json' });
            clientRes.end(JSON.stringify({ valid: true }));
        } else {
            clientRes.writeHead(401, { 'Content-Type': 'application/json' });
            clientRes.end(JSON.stringify({ valid: false }));
        }
        return;
    }

    // ===== 登录页面 =====
    if (pathname === '/login' || pathname === '/login.html') {
        sendLoginPage(clientRes);
        return;
    }

    // ===== 健康检查端点（不要求认证） =====
    if (pathname === '/health') {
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

    // ===== 静态资源白名单（不需要认证） =====
    const STATIC_WHITELIST = [
        '/favicon.ico',
        '/robots.txt',
        '/manifest.json',
    ];
    if (STATIC_WHITELIST.includes(pathname)) {
        forwardToBFF(clientReq, clientRes, opts => http.request(opts));
        return;
    }

    // ===== 认证检查 =====
    if (AUTH_ENABLED) {
        // 优先检查 session token (cookie 或 query param)
        const cookies = parseCookies(clientReq.headers.cookie || '');
        const sessionToken = cookies['hermes_session'] || parsedUrl.searchParams.get('session');
        const authHeader = decodeBasicAuth(clientReq.headers['authorization']);

        let authenticated = false;

        // 方式 1: Session Token
        if (sessionToken && validateSessionToken(sessionToken)) {
            authenticated = true;
        }

        // 方式 2: HTTP Basic Auth
        if (!authenticated && authHeader && authHeader.username === AUTH_USERNAME && authHeader.password === AUTH_PASSWORD) {
            authenticated = true;
            // 生成 session token 以便后续请求使用
            const token = createSessionToken(authHeader.username);
            clientRes.setHeader('Set-Cookie', `hermes_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL / 1000}`);
        }

        if (!authenticated) {
            // 对 HTML 页面请求返回登录页，对 API/静态资源返回 401
            const acceptHeader = clientReq.headers.accept || '';
            if (acceptHeader.includes('text/html') && clientReq.method === 'GET') {
                sendLoginPage(clientRes);
            } else {
                sendAuthRequired(clientRes);
            }
            return;
        }
    }

    // ===== 转发请求到 BFF =====
    forwardToBFF(clientReq, clientRes, opts => http.request(opts));
});

// ==================== 辅助函数 ====================

function parseCookies(cookieHeader) {
    const cookies = {};
    if (!cookieHeader) return cookies;
    cookieHeader.split(';').forEach(pair => {
        const [name, ...rest] = pair.trim().split('=');
        if (name) cookies[name] = rest.join('=');
    });
    return cookies;
}

function forwardToBFF(clientReq, clientRes, requestFactory) {
    const opts = {
        hostname: BFF_HOST,
        port: BFF_PORT,
        path: clientReq.url,
        method: clientReq.method,
        headers: { ...clientReq.headers },
    };
    // 移除 hop-by-hop headers
    delete opts.headers['proxy-connection'];
    delete opts.headers['proxy-authorization'];
    // 删除 host header 避免下游混淆
    delete opts.headers['host'];

    const bffReq = requestFactory(opts, (bffRes) => {
        // 过滤掉 BFF 返回的认证相关 header，避免浏览器误判
        const filteredHeaders = { ...bffRes.headers };
        delete filteredHeaders['www-authenticate'];
        delete filteredHeaders['x-powered-by'];

        clientRes.writeHead(bffRes.statusCode, filteredHeaders);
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
}

function sendLoginPage(res) {
    res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
    });
    res.end(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Hermes Agent - 登录</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    display: flex; justify-content: center; align-items: center;
    min-height: 100vh; margin: 0;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  }
  .card {
    background: white; padding: 48px 40px;
    border-radius: 16px;
    box-shadow: 0 20px 60px rgba(0,0,0,0.15);
    width: 100%; max-width: 400px;
  }
  .card h1 {
    font-size: 28px; font-weight: 700;
    text-align: center; margin-bottom: 8px;
    background: linear-gradient(135deg, #667eea, #764ba2);
    -webkit-background-clip: text; -webkit-text-fill-color: transparent;
    background-clip: text;
  }
  .card p.subtitle { text-align: center; color: #666; margin-bottom: 32px; font-size: 14px; }
  .field { margin-bottom: 20px; }
  .field label { display: block; font-size: 14px; font-weight: 500; color: #333; margin-bottom: 6px; }
  .field input {
    width: 100%; padding: 12px 16px;
    border: 2px solid #e0e0e0; border-radius: 10px;
    font-size: 16px; transition: border-color 0.2s;
    outline: none;
  }
  .field input:focus { border-color: #667eea; }
  .btn {
    width: 100%; padding: 14px;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: white; border: none; border-radius: 10px;
    font-size: 16px; font-weight: 600; cursor: pointer;
    transition: opacity 0.2s, transform 0.1s;
    margin-top: 8px;
  }
  .btn:hover { opacity: 0.9; }
  .btn:active { transform: scale(0.98); }
  .btn:disabled { opacity: 0.6; cursor: not-allowed; transform: none; }
  .error {
    color: #e53e3e; font-size: 14px; text-align: center;
    margin-top: 16px; display: none;
  }
  .error.show { display: block; }
  .spinner {
    display: inline-block; width: 16px; height: 16px;
    border: 2px solid rgba(255,255,255,0.3);
    border-top-color: white; border-radius: 50%;
    animation: spin 0.6s linear infinite;
    vertical-align: middle; margin-right: 6px;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
<div class="card">
  <h1>Hermes Agent</h1>
  <p class="subtitle">请输入密码以继续访问</p>
  <form id="loginForm">
    <div class="field">
      <label for="username">用户名</label>
      <input type="text" id="username" autocomplete="username" placeholder="admin">
    </div>
    <div class="field">
      <label for="password">密码</label>
      <input type="password" id="password" autocomplete="current-password" placeholder="请输入访问密码">
    </div>
    <button type="submit" class="btn" id="submitBtn">登 录</button>
    <div class="error" id="errorMsg"></div>
  </form>
</div>
<script>
const form = document.getElementById('loginForm');
const error = document.getElementById('errorMsg');
const btn = document.getElementById('submitBtn');

// 检查是否已有 session cookie
const cookies = document.cookie.split(';').reduce((acc, c) => {
  const [k, v] = c.trim().split('=');
  if (k) acc[k] = v;
  return acc;
}, {});
if (cookies.hermes_session) {
  // 直接跳转首页，由服务端验证 session
  window.location.replace('/');
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('username').value || 'admin';
  const password = document.getElementById('password').value;
  
  if (!password) {
    error.textContent = '请输入密码';
    error.classList.add('show');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>验证中...';
  error.classList.remove('show');

  try {
    const resp = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });

    if (resp.ok) {
      const data = await resp.json();
      // 服务端会通过 Set-Cookie 设置 session，直接跳转即可
      window.location.replace('/');
    } else {
      const data = await resp.json().catch(() => ({}));
      error.textContent = data.message || '用户名或密码错误';
      error.classList.add('show');
      btn.disabled = false;
      btn.textContent = '登 录';
    }
  } catch (err) {
    error.textContent = '网络错误，请重试';
    error.classList.add('show');
    btn.disabled = false;
    btn.textContent = '登 录';
  }
});
</script>
</body>
</html>`);
}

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
