import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'blog-data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const AUTH_SECRET = process.env.AUTH_SECRET || 'blog-platform-demo-secret';
const TOKEN_DAYS = 7;

const emptyState = {
  users: [],
  posts: [],
  comments: [],
};

let state = null;
let saveQueue = Promise.resolve();

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function sendText(res, statusCode, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

function cookieHeader(name, value, options = {}) {
  const parts = [`${name}=${value}`];
  parts.push('Path=/');
  parts.push('HttpOnly');
  parts.push('SameSite=Lax');
  if (options.maxAgeSeconds !== undefined) {
    parts.push(`Max-Age=${Math.floor(options.maxAgeSeconds)}`);
  }
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const pair of cookieHeader.split(';')) {
    const index = pair.indexOf('=');
    if (index === -1) continue;
    const key = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function signToken(payload) {
  const encoded = base64url(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  const expected = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(encoded)
    .digest('base64url');
  if (signature.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, hash) {
  const comparison = crypto.scryptSync(password, salt, 64).toString('hex');
  if (comparison.length !== hash.length) return false;
  return crypto.timingSafeEqual(Buffer.from(comparison, 'hex'), Buffer.from(hash, 'hex'));
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function cleanText(value) {
  return String(value || '').trim();
}

async function loadState() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    state = JSON.parse(raw);
  } catch {
    state = structuredClone(emptyState);
    await persistState();
  }
  state.users ??= [];
  state.posts ??= [];
  state.comments ??= [];
}

async function persistState() {
  saveQueue = saveQueue.then(async () => {
    const tempFile = `${DATA_FILE}.tmp`;
    await fs.writeFile(tempFile, JSON.stringify(state, null, 2));
    await fs.rename(tempFile, DATA_FILE);
  });
  return saveQueue;
}

function makeId() {
  return crypto.randomUUID();
}

function toPublicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  };
}

function enrichPost(post) {
  const author = state.users.find((user) => user.id === post.authorId);
  const comments = state.comments
    .filter((comment) => comment.postId === post.id)
    .sort((left, right) => new Date(left.createdAt) - new Date(right.createdAt))
    .map((comment) => {
      const commenter = state.users.find((user) => user.id === comment.authorId);
      return {
        id: comment.id,
        body: comment.body,
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt,
        author: commenter ? toPublicUser(commenter) : null,
      };
    });

  return {
    id: post.id,
    title: post.title,
    excerpt: post.excerpt,
    content: post.content,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    author: author ? toPublicUser(author) : null,
    commentCount: comments.length,
    comments,
  };
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function readBody(req) {
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('application/json')) {
    return parseJsonBody(req);
  }
  return {};
}

function currentUser(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const payload = verifyToken(cookies.auth_token);
  if (!payload) return null;
  return state.users.find((user) => user.id === payload.userId) || null;
}

function requireAuth(req, res) {
  const user = currentUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return null;
  }
  return user;
}

function ensurePostExcerpt(content) {
  const text = cleanText(content);
  if (text.length <= 160) return text;
  return `${text.slice(0, 157).trimEnd()}...`;
}

async function handleRegister(req, res, body) {
  const name = cleanText(body.name);
  const email = cleanText(body.email).toLowerCase();
  const password = String(body.password || '');

  if (name.length < 2) return sendJson(res, 400, { error: 'Name must be at least 2 characters.' });
  if (!email.includes('@')) return sendJson(res, 400, { error: 'Please provide a valid email.' });
  if (password.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });

  const existing = state.users.find((user) => user.email === email);
  if (existing) return sendJson(res, 409, { error: 'That email is already registered.' });

  const { salt, hash } = hashPassword(password);
  const user = {
    id: makeId(),
    name,
    email,
    passwordSalt: salt,
    passwordHash: hash,
    createdAt: new Date().toISOString(),
  };
  state.users.push(user);
  await persistState();

  const token = signToken({
    userId: user.id,
    exp: Date.now() + TOKEN_DAYS * 24 * 60 * 60 * 1000,
  });

  res.setHeader('Set-Cookie', cookieHeader('auth_token', encodeURIComponent(token), {
    maxAgeSeconds: TOKEN_DAYS * 24 * 60 * 60,
    secure: false,
  }));
  sendJson(res, 201, { user: toPublicUser(user) });
}

async function handleLogin(req, res, body) {
  const email = cleanText(body.email).toLowerCase();
  const password = String(body.password || '');
  const user = state.users.find((entry) => entry.email === email);
  if (!user) return sendJson(res, 401, { error: 'Invalid email or password.' });
  if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) {
    return sendJson(res, 401, { error: 'Invalid email or password.' });
  }

  const token = signToken({
    userId: user.id,
    exp: Date.now() + TOKEN_DAYS * 24 * 60 * 60 * 1000,
  });
  res.setHeader('Set-Cookie', cookieHeader('auth_token', encodeURIComponent(token), {
    maxAgeSeconds: TOKEN_DAYS * 24 * 60 * 60,
    secure: false,
  }));
  sendJson(res, 200, { user: toPublicUser(user) });
}

async function handleLogout(req, res) {
  res.setHeader('Set-Cookie', cookieHeader('auth_token', '', { maxAgeSeconds: 0 }));
  sendJson(res, 200, { ok: true });
}

async function handleMe(req, res) {
  const user = currentUser(req);
  sendJson(res, 200, { user: user ? toPublicUser(user) : null });
}

async function handlePostsList(req, res) {
  const posts = [...state.posts]
    .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt))
    .map((post) => {
      const author = state.users.find((user) => user.id === post.authorId);
      const commentCount = state.comments.filter((comment) => comment.postId === post.id).length;
      return {
        id: post.id,
        title: post.title,
        excerpt: post.excerpt,
        content: post.content,
        createdAt: post.createdAt,
        updatedAt: post.updatedAt,
        author: author ? toPublicUser(author) : null,
        commentCount,
      };
    });
  sendJson(res, 200, { posts });
}

async function handlePostDetail(req, res, id) {
  const post = state.posts.find((entry) => entry.id === id);
  if (!post) return sendJson(res, 404, { error: 'Post not found.' });
  sendJson(res, 200, { post: enrichPost(post) });
}

async function handleCreatePost(req, res, body) {
  const user = requireAuth(req, res);
  if (!user) return;

  const title = cleanText(body.title);
  const content = cleanText(body.content);
  if (title.length < 3) return sendJson(res, 400, { error: 'Title must be at least 3 characters.' });
  if (content.length < 20) return sendJson(res, 400, { error: 'Post content must be at least 20 characters.' });

  const now = new Date().toISOString();
  const post = {
    id: makeId(),
    authorId: user.id,
    title,
    content,
    excerpt: ensurePostExcerpt(content),
    createdAt: now,
    updatedAt: now,
  };
  state.posts.push(post);
  await persistState();
  sendJson(res, 201, { post: enrichPost(post) });
}

async function handleUpdatePost(req, res, id, body) {
  const user = requireAuth(req, res);
  if (!user) return;

  const post = state.posts.find((entry) => entry.id === id);
  if (!post) return sendJson(res, 404, { error: 'Post not found.' });
  if (post.authorId !== user.id) return sendJson(res, 403, { error: 'You can only edit your own posts.' });

  const title = cleanText(body.title);
  const content = cleanText(body.content);
  if (title.length < 3) return sendJson(res, 400, { error: 'Title must be at least 3 characters.' });
  if (content.length < 20) return sendJson(res, 400, { error: 'Post content must be at least 20 characters.' });

  post.title = title;
  post.content = content;
  post.excerpt = ensurePostExcerpt(content);
  post.updatedAt = new Date().toISOString();
  await persistState();
  sendJson(res, 200, { post: enrichPost(post) });
}

async function handleDeletePost(req, res, id) {
  const user = requireAuth(req, res);
  if (!user) return;

  const index = state.posts.findIndex((entry) => entry.id === id);
  if (index === -1) return sendJson(res, 404, { error: 'Post not found.' });
  if (state.posts[index].authorId !== user.id) return sendJson(res, 403, { error: 'You can only delete your own posts.' });

  state.posts.splice(index, 1);
  state.comments = state.comments.filter((comment) => comment.postId !== id);
  await persistState();
  sendJson(res, 200, { ok: true });
}

async function handleCreateComment(req, res, id, body) {
  const user = requireAuth(req, res);
  if (!user) return;

  const post = state.posts.find((entry) => entry.id === id);
  if (!post) return sendJson(res, 404, { error: 'Post not found.' });

  const text = cleanText(body.body);
  if (text.length < 2) return sendJson(res, 400, { error: 'Comment cannot be empty.' });

  const now = new Date().toISOString();
  const comment = {
    id: makeId(),
    postId: id,
    authorId: user.id,
    body: text,
    createdAt: now,
    updatedAt: now,
  };
  state.comments.push(comment);
  await persistState();
  const commenter = toPublicUser(user);
  sendJson(res, 201, {
    comment: {
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      author: commenter,
    },
  });
}

async function handleDeleteComment(req, res, id) {
  const user = requireAuth(req, res);
  if (!user) return;

  const index = state.comments.findIndex((comment) => comment.id === id);
  if (index === -1) return sendJson(res, 404, { error: 'Comment not found.' });

  const comment = state.comments[index];
  const post = state.posts.find((entry) => entry.id === comment.postId);
  const allowed = comment.authorId === user.id || (post && post.authorId === user.id);
  if (!allowed) return sendJson(res, 403, { error: 'You do not have permission to delete this comment.' });

  state.comments.splice(index, 1);
  await persistState();
  sendJson(res, 200, { ok: true });
}

async function serveStatic(req, res, requestPath) {
  const safePath = requestPath === '/' ? '/index.html' : requestPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    return sendText(res, 403, 'Forbidden');
  }

  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
    };
    res.writeHead(200, {
      'Content-Type': types[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
    });
    res.end(data);
  } catch {
    sendText(res, 404, 'Not found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const method = req.method || 'GET';

    if (url.pathname.startsWith('/api/')) {
      const body = method === 'GET' || method === 'HEAD' ? {} : await readBody(req);

      if (method === 'GET' && url.pathname === '/api/me') return handleMe(req, res);
      if (method === 'POST' && url.pathname === '/api/auth/register') return handleRegister(req, res, body);
      if (method === 'POST' && url.pathname === '/api/auth/login') return handleLogin(req, res, body);
      if (method === 'POST' && url.pathname === '/api/auth/logout') return handleLogout(req, res);
      if (method === 'GET' && url.pathname === '/api/posts') return handlePostsList(req, res);
      if (method === 'POST' && url.pathname === '/api/posts') return handleCreatePost(req, res, body);

      const postMatch = url.pathname.match(/^\/api\/posts\/([^/]+)$/);
      if (postMatch) {
        const id = decodeURIComponent(postMatch[1]);
        if (method === 'GET') return handlePostDetail(req, res, id);
        if (method === 'PUT') return handleUpdatePost(req, res, id, body);
        if (method === 'DELETE') return handleDeletePost(req, res, id);
      }

      const commentMatch = url.pathname.match(/^\/api\/posts\/([^/]+)\/comments$/);
      if (commentMatch && method === 'POST') {
        const id = decodeURIComponent(commentMatch[1]);
        return handleCreateComment(req, res, id, body);
      }

      const singleCommentMatch = url.pathname.match(/^\/api\/comments\/([^/]+)$/);
      if (singleCommentMatch && method === 'DELETE') {
        const id = decodeURIComponent(singleCommentMatch[1]);
        return handleDeleteComment(req, res, id);
      }

      return sendJson(res, 404, { error: 'API route not found.' });
    }

    if (method === 'GET' || method === 'HEAD') {
      return serveStatic(req, res, url.pathname);
    }

    sendJson(res, 405, { error: 'Method not allowed.' });
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: 'Something went wrong on the server.' });
  }
});

await loadState();

server.listen(PORT, HOST, () => {
  console.log(`Blog platform running on http://${HOST}:${PORT}`);
});
