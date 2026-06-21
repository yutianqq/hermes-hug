#!/usr/bin/env node
/**
 * Auth Proxy for Hermes Web UI
 * 
 * 架构：浏览器 → auth-proxy(:7860) → BFF(:7861) → Gateway(:8642)
 * 
 * 认证流程：
 *   1. 未认证 → 返回登录页 (GET, Accept: text/html)
 *   2. 登录提交 → POST /api/auth/login → 验证 → Set-Cookie + redirect
 *   3. 后续请求 → 携带 hermes_session cookie → 放行
 *   4. 也支持 HTTP Basic Auth 作为备选
 */

const http = require('http');
const crypto = require('crypto');

// ==================== 配置 ====================
const LISTEN_PORT = parseInt(process.env.PROXY_PORT || '7860', 10);
const BFF_PORT = parseInt(process.env.BFF_PORT || '7861', 10);
const BFF_HOST = process.env.BFF_HOST || '127.0.0.1';

const AUTH_USERNAME = process.env.AUTH_USERNAME || 'admin';
const AUTH_PASSWORD = process.env.AUTH_PASSWORD || process.env.AUTH_TOKEN || '';
const AUTH_ENABLED = !!AUTH_PASSWORD;

if (!AUTH_ENABLED) {
    console.warn('[auth-proxy] WARNING: AUTH_PASSWORD not set, proxy running without auth!');
}

// ==================== Session Store ====================
const sessionTokens = new Map();
const SESSION_TTL = 24 * 60 * 60 * 1000; // 24 hours

setInterval(() => {
    const now = Date.now();
    for (const [token, data] of sessionTokens) {
        if (data.expires < now) sessionTokens.delete(token);
    }
}, 60 * 60 * 1000);

function createSession(username) {
    const token = crypto.randomBytes(32).toString('hex');
    sessionTokens.set(token, { username, expires: Date.now() + SESSION_TTL });
    return token;
}

function validateSession(token) {
    const data = sessionTokens.get(token);
    if (!data) return false;
    if (data.expires < Date.now()) {
        sessionTokens.delete(token);
        return false;
    }
    data.expires = Date.now() + SESSION_TTL; // renew
    return true;
}

// ==================== Helpers ====================
function parseCookies(cookieHeader) {
    const cookies = {};
    if (!cookieHeader) return cookies;
    cookieHeader.split(';').forEach(pair => {
        const idx = pair.indexOf('=');
        if (idx > 0) {
            cookies[pair.substring(0, idx).trim()] = pair.substring(idx + 1).trim();
        }
    });
    return cookies;
}

function decodeBasicAuth(header) {
    if (!header || !header.startsWith('Basic ')) return null;
    try {
        const decoded = Buffer.from(header.slice(6), 'base64').toString('utf-8');
        const idx = decoded.indexOf(':');
        if (idx === -1) return null;
        return { username: decoded.slice(0, idx), password: decoded.slice(idx + 1) };
    } catch {
        return null;
    }
}

function proxyRequest(clientReq, clientRes) {
    const opts = {
        hostname: BFF_HOST,
        port: BFF_PORT,
        path: clientReq.url,
        method: clientReq.method,
        headers: {},
    };

    // Copy headers, skip hop-by-hop and host
    for (const [k, v] of Object.entries(clientReq.headers)) {
        const lk = k.toLowerCase();
        if (lk === 'proxy-connection' || lk === 'proxy-authorization' || lk === 'host') continue;
        opts.headers[k] = v;
    }

    const bffReq = http.request(opts, (bffRes) => {
        // Strip auth-related headers from downstream
        const headers = {};
        for (const [k, v] of Object.entries(bffRes.headers)) {
            if (k.toLowerCase() === 'www-authenticate') continue;
            headers[k] = v;
        }
        clientRes.writeHead(bffRes.statusCode, headers);
        bffRes.pipe(clientRes);
    });

    bffReq.on('error', (err) => {
        console.error(`[auth-proxy] BFF error: ${err.message}`);
        if (!clientRes.headersSent) {
            clientRes.writeHead(502, { 'Content-Type': 'text/plain' });
            clientRes.end('Bad Gateway');
        }
    });

    clientReq.pipe(bffReq);
}

// ==================== HTML Pages ====================
function sendLoginPage(res) {
    const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hermes Agent</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;background:linear-gradient(135deg,#667eea 0%,#764ba2 100%)}
.card{background:#fff;padding:48px 40px;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.15);width:100%;max-width:400px}
.card h1{font-size:28px;font-weight:700;text-align:center;margin-bottom:8px;background:linear-gradient(135deg,#667eea,#764ba2);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}
.card p.subtitle{text-align:center;color:#666;margin-bottom:32px;font-size:14px}
.field{margin-bottom:20px}
.field label{display:block;font-size:14px;font-weight:500;color:#333;margin-bottom:6px}
.field input{width:100%;padding:12px 16px;border:2px solid #e0e0e0;border-radius:10px;font-size:16px;outline:none;transition:border-color .2s}
.field input:focus{border-color:#667eea}
.btn{width:100%;padding:14px;background:linear-gradient(135deg,#667eea,#764ba2);color:#fff;border:none;border-radius:10px;font-size:16px;font-weight:600;cursor:pointer;margin-top:8px}
.btn:hover{opacity:.9}
.btn:disabled{opacity:.6;cursor:not-allowed}
.error{color:#e53e3e;font-size:14px;text-align:center;margin-top:16px;display:none}
.error.show{display:block}
</style>
</head>
<body>
<div class="card">
  <h1>Hermes Agent</h1>
  <p class="subtitle">请输入访问密码</p>
  <form id="f">
    <div class="field">
      <label for="u">用户名</label>
      <input type="text" id="u" autocomplete="username" placeholder="admin">
    </div>
    <div class="field">
      <label for="p">密码</label>
      <input type="password" id="p" autocomplete="current-password" placeholder="请输入密码">
    </div>
    <button type="submit" class="btn" id="b">登 录</button>
    <div class="error" id="e"></div>
  </form>
</div>
<script>
(function(){
  var f=document.getElementById('f'),e=document.getElementById('e'),b=document.getElementById('b');
  f.addEventListener('submit',function(ev){
    ev.preventDefault();
    var u=document.getElementById('u').value||'admin';
    var p=document.getElementById('p').value;
    if(!p){e.textContent='请输入密码';e.className='error show';return;}
    b.disabled=true;b.textContent='验证中...';e.className='error';
    fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:u,password:p})})
      .then(function(r){
        if(r.ok){window.location.replace('/');}
        else{return r.json().then(function(d){throw new Error(d.message||'密码错误');});}
      })
      .catch(function(err){
        e.textContent=err.message||'网络错误，请重试';
        e.className='error show';
        b.disabled=false;b.textContent='登 录';
      });
  });
})();
</script>
</body>
</html>`;
    res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(html, 'utf-8'),
    });
    res.end(html);
}

function send401(res) {
    res.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Hermes Agent", charset="UTF-8"',
        'Content-Type': 'text/plain',
    });
    res.end('Unauthorized');
}

// ==================== Server ====================
const server = http.createServer((clientReq, clientRes) => {
    // Always handle uncaught errors
    clientRes.on('error', () => {});

    let url;
    try {
        url = new URL(clientReq.url, `http://${clientReq.headers.host || 'localhost'}`);
    } catch {
        clientRes.writeHead(400);
        clientRes.end('Bad Request');
        return;
    }

    const pathname = url.pathname;

    // ---- Public endpoints (no auth required) ----

    // Login API
    if (pathname === '/api/auth/login' && clientReq.method === 'POST') {
        let body = '';
        clientReq.on('data', c => body += c);
        clientReq.on('end', () => {
            try {
                const { username, password } = JSON.parse(body);
                if (AUTH_ENABLED && username === AUTH_USERNAME && password === AUTH_PASSWORD) {
                    const token = createSession(username);
                    const cookie = `hermes_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL / 1000}`;
                    clientRes.writeHead(200, {
                        'Content-Type': 'application/json',
                        'Set-Cookie': cookie,
                    });
                    clientRes.end(JSON.stringify({ success: true }));
                    console.log('[auth-proxy] User logged in');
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

    // Login page
    if (pathname === '/login') {
        sendLoginPage(clientRes);
        return;
    }

    // Health check
    if (pathname === '/health') {
        // Check BFF health
        const hc = http.request({ hostname: BFF_HOST, port: BFF_PORT, path: '/health', method: 'GET', timeout: 3000 }, (bffRes) => {
            clientRes.writeHead(bffRes.statusCode, { 'Content-Type': 'application/json' });
            let data = '';
            bffRes.on('data', c => data += c);
            bffRes.on('end', () => clientRes.end(data));
        });
        hc.on('error', () => {
            clientRes.writeHead(200, { 'Content-Type': 'application/json' });
            clientRes.end(JSON.stringify({ status: 'ok', bff: 'unreachable' }));
        });
        hc.end();
        return;
    }

    // ---- Auth check ----
    if (AUTH_ENABLED) {
        const cookies = parseCookies(clientReq.headers.cookie || '');
        const sessionToken = cookies['hermes_session'] || url.searchParams.get('session');
        const basicAuth = decodeBasicAuth(clientReq.headers['authorization']);

        let authed = false;

        // Method 1: Session cookie
        if (sessionToken && validateSession(sessionToken)) {
            authed = true;
        }

        // Method 2: HTTP Basic Auth
        if (!authed && basicAuth && basicAuth.username === AUTH_USERNAME && basicAuth.password === AUTH_PASSWORD) {
            authed = true;
            // Set session cookie for future requests
            const token = createSession(basicAuth.username);
            clientRes.setHeader('Set-Cookie', `hermes_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL / 1000}`);
        }

        if (!authed) {
            const accept = clientReq.headers.accept || '';
            if (accept.includes('text/html') && clientReq.method === 'GET') {
                sendLoginPage(clientRes);
            } else {
                send401(clientRes);
            }
            return;
        }
    }

    // ---- Forward to BFF ----
    proxyRequest(clientReq, clientRes);
});

// ==================== Start ====================
server.on('error', (err) => {
    console.error(`[auth-proxy] Server error: ${err.message}`);
    process.exit(1);
});

server.listen(LISTEN_PORT, '0.0.0.0', () => {
    console.log(`[auth-proxy] Listening on 0.0.0.0:${LISTEN_PORT} → ${BFF_HOST}:${BFF_PORT}`);
    console.log(`[auth-proxy] Auth: ${AUTH_ENABLED ? 'ENABLED (user: ' + AUTH_USERNAME + ')' : 'DISABLED'}`);
});

process.on('SIGTERM', () => {
    console.log('[auth-proxy] Shutting down...');
    server.close(() => process.exit(0));
});
process.on('SIGINT', () => {
    server.close(() => process.exit(0));
});
