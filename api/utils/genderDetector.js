// Detects a customer's gender ONLY from the way they talk about themselves
// ("main le sakti hu" / "main kar sakta hu"). Names are never used.
// Gujarati and English first-person verbs carry no gender, so they stay unknown.

const START = '(?<![\\p{L}\\p{M}])';
const END = '(?![\\p{L}\\p{M}])';

// Hinglish: a listed verb followed by "hu" is always first person.
const STEM = '(?:sak|saka|sk|chah|chaha|chaah|cha|kar|kr|le|de|reh|rah|soch|dekh|ja|jaa|aa|bol|puch|pooch|samajh|mang|kharid|khareed|bhej)';
const FUTURE_STEM = '(?:kar|kr|le|l|de|d|ja|jaa|dekh|bata|bol|kharid|khareed|mang|soch|bhej)';
const HU = '(?:hu|hun|hoon|hoo)';

// Hindi (Devanagari)
const HI_STEM = '(?:सक|चाह|कर|ले|दे|रह|सोच|देख|जा|आ|बोल|पूछ|समझ|खरीद)';
const HI_HU = '(?:हूँ|हूं|हु|हू)';

const build = (source) => new RegExp(`${START}(?:${source})${END}`, 'iu');

const FEMALE_PATTERNS = [
  build(`(?:${STEM}ti|rahi|rhi|gayi|chuki|wali)\\s+${HU}`),
  build(`${FUTURE_STEM}(?:ungi|oongi)`),
  build(`(?:${HI_STEM}ती|रही|गई|गयी|चुकी|वाली)\\s*${HI_HU}`),
  build('(?:(?:कर|ल|द|देख|खरीद)ू|(?:जा|बता)ऊ)[ँं]गी'),
  // Marathi: needs "मी" (I) in the same sentence
  build('मी(?![\\p{L}\\p{M}])[^.?!।\\n]{0,40}?(?<![\\p{L}\\p{M}])(?:शकते|घेते|करते|बघते|इच्छिते)'),
];

const MALE_PATTERNS = [
  build(`(?:${STEM}ta|raha|rha|gaya|chuka|wala)\\s+${HU}`),
  build(`${FUTURE_STEM}(?:unga|oonga)`),
  build(`(?:${HI_STEM}ता|रहा|गया|चुका|वाला)\\s*${HI_HU}`),
  build('(?:(?:कर|ल|द|देख|खरीद)ू|(?:जा|बता)ऊ)[ँं]गा'),
  build('मी(?![\\p{L}\\p{M}])[^.?!।\\n]{0,40}?(?<![\\p{L}\\p{M}])(?:शकतो|घेतो|करतो|बघतो|इच्छितो)'),
];

/** @returns {'female'|'male'|null} null when there is no evidence or it conflicts */
export function detectGenderFromText(text) {
  if (!text || typeof text !== 'string') return null;
  const female = FEMALE_PATTERNS.some(re => re.test(text));
  const male = MALE_PATTERNS.some(re => re.test(text));
  if (female === male) return null;
  return female ? 'female' : 'male';
}

/** Current message wins, then the saved value, then the customer's recent messages. */
export function resolveCustomerGender(message, history = [], savedGender = null) {
  const fromMessage = detectGenderFromText(message);
  if (fromMessage) return fromMessage;
  if (savedGender) return savedGender;
  for (let i = (history || []).length - 1; i >= 0; i--) {
    if (history[i]?.role !== 'user') continue;
    const fromHistory = detectGenderFromText(history[i].text);
    if (fromHistory) return fromHistory;
  }
  return null;
}
