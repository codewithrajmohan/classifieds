// Fills an empty database with sample accounts and posts, for trying the app locally.
import { hashPassword } from '../auth.js';
import { get, run } from '../db.js';
import { parsePost, savePost } from '../posts.js';

if (get('SELECT 1 FROM users LIMIT 1')) {
  console.error('The database already has accounts, so no sample data was added.');
  process.exit(1);
}
const password = await hashPassword('demo1234');
const ids = ['Maya', 'Daniel', 'Priya'].map((name) =>
  Number(run('INSERT INTO users (name, email, password, verified_at, created_at) VALUES (?,?,?,?,?)', name, `${name.toLowerCase()}@example.com`, password, Date.now(), Date.now() - 90 * 86400_000).lastInsertRowid));

// [owner, type, title, category, price, condition, location, description]
const rows = [
  [0, 'sell', 'Oak dining table with four chairs', 'home', '280', 'Good', 'Riverside', 'Solid oak, seats four comfortably. Light scratches on one end. You will need a van and a second pair of hands.'],
  [1, 'want', 'Dining table for a small flat', 'home', '300', 'Fair', 'Old Town', 'Moving in next month and need a table that fits a 2.5 m wall. Happy to collect on a weekend.'],
  [1, 'sell', 'Road bike, 54 cm frame', 'sports', '420', 'Good', 'Old Town', 'Aluminium frame, serviced this spring with new chain and brake pads. Selling because I moved up a size.'],
  [2, 'want', 'Commuter or road bike under 500', 'sports', '500', '', 'Hillcrest', 'I am 172 cm tall and ride about 8 km each way. Rack mounts would be a bonus.'],
  [2, 'sell', 'iPhone 13, 128 GB, unlocked', 'electronics', '310', 'Like new', 'Hillcrest', 'Battery health 89%. Always kept in a case. Comes with box and cable.'],
  [0, 'want', 'Unlocked iPhone for my dad', 'electronics', '350', 'Good', 'Riverside', 'Any model from the last five years is fine as long as the battery holds a full day.'],
  [0, 'want', 'Guitar teacher for a beginner', 'services', '', '', 'Riverside', 'Looking for weekly one-hour lessons for my 12-year-old, evenings or Saturday mornings.'],
  [1, 'sell', 'Moving boxes, about 25', 'other', '0', 'Fair', 'Old Town', 'Mixed sizes, already flattened. First to collect gets them all.'],
  [2, 'sell', 'Fold-flat pushchair', 'kids', '95', 'Good', 'Hillcrest', 'One-hand fold, rain cover included. Smoke-free, pet-free home.'],
  [0, 'sell', 'Weekend house painting', 'services', '35', '', 'Riverside', 'Price is per hour. Interior rooms, own brushes and dust sheets. References on request.'],
  [1, 'want', 'Room to rent from March', 'property', '750', '', 'Old Town', 'Quiet professional, non-smoker, no pets. Monthly budget includes bills.'],
  [2, 'sell', 'Box of 40 crime paperbacks', 'books', '30', 'Good', 'Hillcrest', 'Mostly Scandinavian and British. Selling as one lot.'],
];
rows.forEach(([who, type, title, category, price, condition, location, description], i) => {
  const form = parsePost({ type, title, category, price, condition, location, description, negotiable: i % 2 ? '1' : '' });
  if (Object.keys(form.errors).length) throw new Error(`${title}: ${JSON.stringify(form.errors)}`);
  const id = savePost(ids[who], form);
  run('UPDATE posts SET created_at = ? WHERE id = ?', Date.now() - (i * 7 + 1) * 3600_000, id);
});
console.log(`Added ${rows.length} posts. Log in as maya@example.com, daniel@example.com or priya@example.com with password demo1234.`);
