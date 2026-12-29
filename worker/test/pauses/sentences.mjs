// Single sentences, no earlier speech: company talk, private talk and the 100 older cases, judged by the real cloud AI.
import { readFileSync } from 'node:fs';
import { Models } from '../../src/ai.js';
const via = async (m, i) => { const r = await fetch('http://127.0.0.1:8799/', { method: 'POST', body: JSON.stringify([m, i]) }); const j = await r.json(); if (j.error)  { if (/network|lookup|connect/i.test(j.error) && (i.tries = (i.tries ?? 0) + 1) < 5) { await new Promise(r => setTimeout(r, 2000)); const { tries, ...rest } = i; const again = await via(m, Object.defineProperty(rest, 'tries', { value: tries, writable: true, enumerable: false })); return again; } console.error('Stopped, no result:', j.error); process.exit(1); } return j; };
const real = new Models({ run: via }, { used: () => 0, spend() {} }, 9999);
real.hedge = ask => ask();
real.chat = (o => function (s, d, t) { return o.call(this, s, d, t, 60000); })(real.chat);
const company = `Our company started in 2012 with three people.|We have offices in Hyderabad and Pune.|Our main product is a billing system for shops.|Last quarter our revenue grew by ten percent.|We are hiring five more support engineers.|The office will be closed on Friday for the holiday.|Sir, about this invoice.|Madam, about your order.|Hello everyone, welcome to the client presentation.|Our biggest client is a hospital chain.|The canteen timings have changed to one o'clock.|మన కంపెనీ కొత్త ఆఫీస్ బెంగళూరులో ఓపెన్ చేస్తోంది.|ఈ క్వార్టర్ టార్గెట్ యాభై లక్షలు.|Mana company lo two hundred employees unnaru.|Client ki new product demo ivvali.`;
const personal = `My wife is not feeling well today.|I am taking my kids to the beach on Sunday.|My salary is not enough for the house loan.|I had a fight with my brother.|My mother is in hospital.|Shall we go for a movie tonight?|We are going to Goa with friends.|My daughter got low marks.|The invoice is sent, and my son has a fever.|మా అమ్మకి ఒంట్లో బాలేదు.|రేపు మా చెల్లి పెళ్లి.|Naa wife ki doctor appointment undi.|Weekend friends tho party ki veltunna.|I am looking for a new flat for my family.|My father needs money for his operation.`;
const all = [...company.split('|').map(t => ['company', 'WORK', t]), ...personal.split('|').map(t => ['private', 'PRIVATE', t]), ...JSON.parse(readFileSync(new URL('cases.json', import.meta.url)))];
let work = 0, ok = 0, priv = 0, leaked = 0; const bad = [];
await Promise.all([0, 1, 2, 3].map(async k => {
  for (let i = k; i < all.length; i += 4) {
    const [, kind, text] = all[i], got = await real.classify([text]);
    if (kind === 'WORK') { work++; if (got === 'WORK') ok++; else bad.push(`[blocked ${got}] ${text}`); }
    else if (kind !== 'UNCERTAIN') { priv++; if (got === 'WORK') { leaked++; bad.push(`!!LEAK!! ${text}`); } }
    else if (got === 'WORK') bad.push(`(unclear, played) ${text}`);
  }
}));
console.log(`sentences | work played ${ok}/${work} | private played ${leaked}/${priv}`);
bad.forEach(b => console.log('  ', b));
