import { io } from 'socket.io-client';

const API_URL = 'http://localhost:3000';

async function main() {
  const token = process.argv[2];
  const username = process.argv[3] || 'anonymous';

  if (!token) {
    console.log('Usage: node client.js <shared-token> [name]');
    process.exit(1);
  }

  console.log(`Connecting as ${username} with token ${token.slice(0, 6)}...`);

  const socket = io(API_URL, {
    auth: { token, name: username },
    reconnection: true
  });

  socket.on('connect', () => {
    console.log('Connected to server!');
  });

  socket.on('welcome', (data) => {
    console.log(data.message);
    if (data.authMode === 'shared-token') {
      console.log(`Identity by token: ${data.role}`);
    }
  });

  socket.on('message', (data) => {
    const roleText = data.role ? ` (${data.role})` : '';
    console.log(`[${data.username}${roleText}]: ${data.text}`);
  });

  socket.on('user_joined', (data) => {
    const roleText = data.role ? ` (${data.role})` : '';
    console.log(`>> ${data.message}${roleText}`);
  });

  socket.on('user_left', (data) => {
    const roleText = data.role ? ` (${data.role})` : '';
    console.log(`>> ${data.message}${roleText}`);
  });

  socket.on('role_update', (data) => {
    console.log(`Role updated by token ownership: ${data.role}`);
  });

  socket.on('private_message', (data) => {
    console.log(`[Private from ${data.from}]: ${data.text}`);
  });

  socket.on('connect_error', (err) => {
    console.error('Connection error:', err.message);
  });

  socket.on('disconnect', () => {
    console.log('Disconnected from server');
    process.exit(0);
  });

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (input) => {
    const text = input.trim();
    if (!text) return;
    
    const [cmd, ...rest] = text.split(' ');
    
    if (cmd === '/quit') {
      socket.disconnect();
      process.exit(0);
    } else if (cmd === '/users') {
      console.log('Online users not tracked in CLI client');
    } else {
      socket.emit('message', { text });
    }
  });

  console.log('\nCommands: /quit to exit, or just type to send message\n');
}

main();
