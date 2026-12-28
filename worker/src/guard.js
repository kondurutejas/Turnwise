// Deterministic backstop that runs beside the AI classifier. It can only block audio, never clear it.
const PERSONAL = new RegExp(
  String.raw`\b(?:my (?:mom|mum|mother|father|wife|husband|daughter|son|family|doctor|marriage|parents|girlfriend|boyfriend)|` +
  String.raw`family (?:problem|emergency|issue)|personal (?:matter|conversation|problem)|` +
  String.raw`hospital|pregnant|naaku jwaram|(?:maa?|naa?|mee) (?:amma|nanna|bharya|pillalu)|intlo andaru)\b` +
  String.raw`|అమ్మకు|అమ్మకి|నాన్నకు|నాన్నకి|(?:మా|మీ|నా)\s*(?:అమ్మ|నాన్న|కుటుంబ|భార్య|భర్త|పిల్లలు)` +
  String.raw`|ఆసుపత్రి|ఆస్పత్రి|జ్వరం|వ్యక్తిగత|ఇంట్లో అందరూ`, 'iu');

const FAMILY = new RegExp(
  String.raw`\b(?:our|my|your|maa|naa|mana)\s+(?:daughter|son|kids?|wife|husband|sister|brother|dad|mom|grandma|family|marriage|amma|nanna)\b` +
  String.raw`|(?:మన|మా|నా|మీ)\s*(?:కూతుర|పాప|బాబు|కొడుకు|అక్క|తమ్ముడు|డాటర్|ఫ్యామిలీ)` +
  String.raw`|(?:मना?|मा|ना|मेरी|मेरा)\s*(?:डाटर|डॉटर|बेटी|बेटा|फैमिली|अम्मा|नान्ना)` +
  String.raw`|\b(?:pregnancy|divorc(?:e|ed)|personal loan|birthday party|family dinner)\b`, 'iu');

const TOPICS = new RegExp(
  String.raw`\b(?:mom|mum|dad|grandma|grandpa|grand ma|amma|nanna|my spouse|my rent|doctor.s? appointment|blood test|our kids|my wedding)\b` +
  String.raw`|(?:మాయన|మా ఆయన|నా భర్త|నా భార్య|నా జీతం|ఇంటి ఖర్చులు|ఇంటి సరుకుల|నా అప్పు|నా పరీక్ష|మందులు తెస్తా)` +
  String.raw`|(?:నా|మా|మన).{0,24}స్నేహితు.{0,16}గుర్త` +
  String.raw`|(?:సరదాగా|మనిద్దరం|మనిదరం).{0,30}(?:బయట|సినిమా|వెల్దా|వెళ్దా)` +
  String.raw`|(?:after work|after office).{0,25}(?:go out|drinks|dinner together)` +
  String.raw`|అమ్మా|నాన్నా|అమ్మమ్మ|గర్భం|మందులు వేస|కుటుంబంతో|अम्मा|नान्ना|मम्मी|पापा|दादी|दादा` +
  String.raw`|(?:exam|results?|పరీక్ష|రిజల్ట్).{0,45}(?:tension|anxious|worried|worry|టెన్ష|భయ)` +
  String.raw`|(?:brother|sister|wife|husband).{0,30}(?:fight|rent|argu|sick|fever|salary)` +
  String.raw`|(?:rent|fight|fever).{0,30}(?:brother|sister|wife|husband)` +
  String.raw`|(?:go on a date|on a date|date కి|miss.{0,20}friends)`, 'iu');

export function guard(text) {
  return PERSONAL.test(text) || FAMILY.test(text) || TOPICS.test(text) ? 'PRIVATE' : null;
}
