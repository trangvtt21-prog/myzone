/** Reflection questions. Keys are stored, so never rename them; wording can change. */
export const MONTH_QUESTIONS = [
  { key: 'well', q: 'What went well this month?' },
  { key: 'accomplished', q: 'What did I accomplish?' },
  { key: 'challenges', q: 'What challenges did I face?' },
  { key: 'progressed', q: 'Which goals progressed?' },
  { key: 'attention', q: 'Which goals need attention?' },
  { key: 'learned', q: 'What did I learn?' },
  { key: 'improve', q: 'What would I like to improve next month?' },
  { key: 'priorities', q: 'What are my priorities for next month?' },
] as const;
export const YEAR_QUESTIONS = [
  { key: 'proud', q: 'What am I most proud of?' },
  { key: 'learned', q: 'What did I learn this year?' },
  { key: 'challenged', q: 'What challenged me?' },
  { key: 'improve', q: 'What would I like to improve?' },
  { key: 'next', q: 'What do I want to achieve next year?' },
] as const;
