/* Give an account the 'admin' role — the HR panel's /admin section.

   /admin is where admins are made, so the very first one has to come
   from here. Run it once against the live database for whoever will manage the
   accounts; after that, admins grant admin to others from the panel itself.

   Existing account — adds 'admin' to its roles, nothing else changes:
     node scripts/grantAdmin.mjs --email someone@centrepointhospitality.in

   No account yet — creates one with only the admin role:
     node scripts/grantAdmin.mjs --email someone@... --name "Full Name" --password "at-least-6"

   --dry prints what would happen and writes nothing.
   Needs MONGODB_URI in backend/.env (the same database the server uses). */
import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import User, { migrateRoles } from '../src/models/User.js';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const email = String(opt('email') || '').trim().toLowerCase();
const name = opt('name');
const password = opt('password');
const dry = args.includes('--dry');

if (!email) {
  console.error('Usage: node scripts/grantAdmin.mjs --email <email> [--name "<name>" --password "<password>"] [--dry]');
  process.exit(1);
}
if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI is not set — put it in backend/.env (the same database the server uses).');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
console.log(`Connected to ${mongoose.connection.name}.`);
await migrateRoles();

const user = await User.findOne({ email });
if (user) {
  if (user.roles.includes('admin')) {
    console.log(`${user.name} <${email}> already has admin access. Nothing to do.`);
  } else if (dry) {
    console.log(`Would add admin to ${user.name} <${email}> (roles now: ${user.roles.join(', ')}).`);
  } else {
    user.roles = [...user.roles, 'admin'];
    user.active = true;
    await user.save();
    console.log(`Admin access granted to ${user.name} <${email}> — roles: ${user.roles.join(', ')}.`);
  }
} else if (!name || !password || String(password).length < 6) {
  console.error(`No account for ${email}. To create one, pass --name and --password (6+ characters).`);
  process.exitCode = 1;
} else if (dry) {
  console.log(`Would create admin account ${name} <${email}>.`);
} else {
  await User.create({
    name, email, roles: ['admin'], designation: 'Site Administrator',
    password_hash: await bcrypt.hash(String(password), 10),
  });
  console.log(`Admin account created: ${name} <${email}>.`);
}

await mongoose.disconnect();
