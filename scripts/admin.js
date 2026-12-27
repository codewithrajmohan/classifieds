// npm run admin -- make-admin someone@example.com
// npm run admin -- set-password someone@example.com 'new password'
import { hashPassword } from '../auth.js';
import { get, run } from '../db.js';

const [command, email, password] = process.argv.slice(2);
const user = email && get('SELECT id, name FROM users WHERE email = ?', email);
if (!['make-admin', 'set-password'].includes(command) || !email || (command === 'set-password' && !(password?.length >= 8))) {
  console.error('Usage:\n  npm run admin -- make-admin EMAIL\n  npm run admin -- set-password EMAIL NEW_PASSWORD   (8+ characters)');
  process.exit(1);
}
if (!user) {
  console.error('No account uses that email.');
  process.exit(1);
}
if (command === 'make-admin') run('UPDATE users SET is_admin = 1 WHERE id = ?', user.id);
else {
  run('UPDATE users SET password = ? WHERE id = ?', await hashPassword(password), user.id);
  run('DELETE FROM sessions WHERE user_id = ?', user.id);
}
console.log(`Done: ${command} for ${user.name}.`);
