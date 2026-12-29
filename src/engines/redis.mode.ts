// Подсветка команд Redis для редактора и для кода внутри текста урока.
export const redisMode = {
  name: 'redis',
  startState: () => ({ first: true }),
  token(s: any, state: { first: boolean }) {
    if (s.sol()) state.first = true;
    if (s.eatSpace()) return null;
    if (state.first && s.peek() === '#') { s.skipToEnd(); return 'comment'; }
    if (state.first && s.match(/^(wait|repeat)\b/i)) { if (s.current().toLowerCase() === 'wait') state.first = false; else s.match(/^\s+\d+/); return 'meta'; }
    if (state.first) { s.match(/^\S+/); state.first = false; return 'keyword'; }
    if (s.match(/^"(\\.|[^"\\])*"?/) || s.match(/^'[^']*'?/)) return 'string';
    if (s.match(/^-?\d+(\.\d+)?(?=\s|$)/)) return 'number';
    s.match(/^\S+/); return /^(ex|px|nx|xx|gt|lt|ch|get|keepttl|withscores|rev|byscore|limit|incr|left|right)$/i.test(s.current()) ? 'keyword' : null;
  },
};
