// First run only: demo accounts with new random passphrases, saved in mobile_state (never in Git).
import { randomBytes, pbkdf2Sync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const make = () => { const pass = 'demo-' + randomBytes(5).toString('hex'), salt = randomBytes(16);
  return { pass, salt: salt.toString('hex'), verifier: pbkdf2Sync(pass, salt, 100000, 32, 'sha256').toString('hex') }; };
const admin = make(), staff = make(), pick = ({ salt, verifier }) => ({ salt, verifier });
const people = [['demo01', 'Rahul (Demo)', 'Sales'], ['demo02', 'Priya (Demo)', 'Support'], ['demo03', 'Arjun (Demo)', 'Engineering']];
const r = await fetch('http://127.0.0.1:8790/api/import', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.SETUP_KEY },
  body: JSON.stringify({ operators: [{ login: 'admin', department: null, ...pick(admin) }], events: [],
    employees: people.map(([username, name, role]) => ({ username, name, role, department: role, disabled: 0, ...pick(staff) })) }) });
if (!r.ok) { console.error(await r.text()); process.exit(1); }
writeFileSync(process.argv[2], `Demo on this Mac only\n\nDashboard  http://127.0.0.1:8790\n  Username: admin\n  Password: ${admin.pass}\n\nEmployee app (Simulator)\n  ID: demo01\n  Passphrase: ${staff.pass}\n`, { mode: 0o600 });
