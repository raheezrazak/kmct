'use strict';
// Usage: npm run reset-password -- <username> <new-password>
// Creates the user as an admin if it doesn't exist (handy if you are locked out).
const db = require('../src/db');
const { hashPassword } = require('../src/auth');

const [username, password] = process.argv.slice(2);
if (!username || !password || password.length < 8) {
  console.error('Usage: npm run reset-password -- <username> <new-password (min 8 chars)>');
  process.exit(1);
}
db.init();
const user = db.get('SELECT * FROM users WHERE username = ?', username);
if (user) {
  db.run('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?', hashPassword(password), user.id);
  db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
  console.log(`Password reset for ${username}.`);
} else {
  db.run("INSERT INTO users (username, name, role, password_hash) VALUES (?, ?, 'admin', ?)", username, username, hashPassword(password));
  console.log(`Admin user ${username} created.`);
}
