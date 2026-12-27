import path from 'node:path';

const root = import.meta.dirname;
const env = process.env;

export const config = {
  siteName: env.SITE_NAME || 'Haves & Wants',
  currency: env.CURRENCY || '$',
  port: Number(env.PORT) || 3000,
  dataDir: path.resolve(root, env.DATA_DIR || 'data'),
  // Set to 1 when running behind one reverse proxy (nginx, Render, Fly...),
  // so client IPs and HTTPS are detected correctly.
  trustProxy: Number(env.TRUST_PROXY) || 0,
  pageSize: 24,
  maxPhotos: 6,
  maxPhotoBytes: 12 * 1024 * 1024,
  sessionDays: 30,
};

export const CATEGORIES = [
  ['vehicles', 'Vehicles', 'car'],
  ['property', 'Property & rooms', 'house'],
  ['electronics', 'Electronics', 'smartphone'],
  ['home', 'Home & furniture', 'sofa'],
  ['fashion', 'Fashion', 'shirt'],
  ['kids', 'Baby & kids', 'baby'],
  ['sports', 'Sports & outdoors', 'dumbbell'],
  ['books', 'Books & hobbies', 'book-open'],
  ['pets', 'Pet supplies', 'paw-print'],
  ['services', 'Services', 'wrench'],
  ['jobs', 'Jobs', 'briefcase'],
  ['other', 'Everything else', 'package'],
].map(([id, name, icon]) => ({ id, name, icon }));

export const categoryById = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
export const CONDITIONS = ['New', 'Like new', 'Good', 'Fair', 'For parts'];
