import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const server = createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

const PORT = 3000;
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const SHARED_TOKEN = process.env.SHARED_TOKEN || 'demo-shared-token-123';

const users = new Map();
const sessions = new Map();
const sharedTokenOwners = new Map();

function createToken() {
  return crypto.randomBytes(32).toString('hex');
}

function issueSession(username) {
  const token = createToken();
  sessions.set(token, {
    username,
    expiresAt: Date.now() + TOKEN_TTL_MS
  });
  return token;
}

function getSession(token) {
  const session = sessions.get(token);
  if (!session) return null;

  if (session.expiresAt < Date.now()) {
    sessions.delete(token);
    return null;
  }

  return session;
}

function assignSharedRole(token, socketId) {
  const ownerSocketId = sharedTokenOwners.get(token);
  if (!ownerSocketId) {
    sharedTokenOwners.set(token, socketId);
    return 'client';
  }
  return ownerSocketId === socketId ? 'client' : 'other';
}

function releaseSharedRole(token, socketId, ioInstance) {
  const ownerSocketId = sharedTokenOwners.get(token);
  if (ownerSocketId !== socketId) return;

  const replacement = [...ioInstance.sockets.sockets.values()]
    .find(s => s.id !== socketId && s.user?.authMode === 'shared-token' && s.user?.token === token);

  if (replacement) {
    sharedTokenOwners.set(token, replacement.id);
    replacement.user.role = 'client';
    replacement.emit('role_update', { role: 'client' });
  } else {
    sharedTokenOwners.delete(token);
  }
}

app.use(express.json());
app.use(express.static(join(__dirname, 'public')));

app.post('/api/register', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  if (users.has(username)) {
    return res.status(409).json({ error: 'Username already exists' });
  }

  const user = { username, password };
  users.set(username, user);

  const token = issueSession(username);

  res.json({ token, username, message: 'Registration successful' });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;

  const user = users.get(username);
  if (!user || user.password !== password) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = issueSession(username);
  res.json({ token, username, message: 'Login successful' });
});

io.use((socket, next) => {
  const token = socket.handshake.auth.token;

  if (!token) {
    return next(new Error('Authentication required'));
  }

  const session = getSession(token);
  if (session) {
    console.log(`[AUTH][SESSION] username=${session.username}`);
    socket.user = { username: session.username, authMode: 'session', token };
    return next();
  }

  if (token !== SHARED_TOKEN) {
    console.log(`[AUTH][SHARED] rejected token=${token.slice(0, 6)}...`);
    return next(new Error('Invalid shared token'));
  }

  console.log(`[AUTH][SHARED] accepted token=${token}`);

  const providedName = socket.handshake.auth.name?.trim();
  socket.user = {
    username: providedName || `token-${token.slice(0, 6)}`,
    authMode: 'shared-token',
    token
  };
  next();
});

io.on('connection', (socket) => {
  if (socket.user.authMode === 'shared-token') {
    socket.user.role = assignSharedRole(socket.user.token, socket.id);
  } else {
    socket.user.role = 'user';
  }

  console.log(`User connected: ${socket.user.username}`);

  socket.emit('welcome', {
    message: `Welcome ${socket.user.username}!`,
    role: socket.user.role,
    authMode: socket.user.authMode
  });

  socket.broadcast.emit('user_joined', { 
    username: socket.user.username,
    role: socket.user.role,
    message: `${socket.user.username} has joined the chat`
  });

  socket.on('message', (data) => {
    io.emit('message', {
      username: socket.user.username,
      role: socket.user.role,
      text: data.text,
      timestamp: new Date().toISOString()
    });
  });

  socket.on('private_message', ({ to, text }) => {
    const targetSocket = [...io.sockets.sockets.values()]
      .find(s => s.user.username === to);
    
    if (targetSocket) {
      targetSocket.emit('private_message', {
        from: socket.user.username,
        text,
        timestamp: new Date().toISOString()
      });
      socket.emit('private_message', {
        to,
        text,
        timestamp: new Date().toISOString()
      });
    } else {
      socket.emit('error', { message: 'User not found or offline' });
    }
  });

  socket.on('disconnect', () => {
    if (socket.user.authMode === 'shared-token') {
      releaseSharedRole(socket.user.token, socket.id, io);
    }

    console.log(`User disconnected: ${socket.user.username}`);
    io.emit('user_left', { 
      username: socket.user.username,
      role: socket.user.role,
      message: `${socket.user.username} has left the chat`
    });
  });
});

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`[SHARED TOKEN] ${SHARED_TOKEN}`);
});
