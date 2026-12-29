// Подсветка GraphQL: запросы и схемы.
export const gqlMode = {
  name: 'graphql',
  token(s: any) {
    if (s.eatSpace()) return null;
    if (s.peek() === '#') { s.skipToEnd(); return 'comment'; }
    if (s.match(/^"([^"\\]|\\.)*"?/)) return 'string';
    if (s.match(/^-?\d+(\.\d+)?/)) return 'number';
    if (s.match(/^\$\w+/) || s.match(/^@\w+/)) return 'meta';
    if (s.match(/^\w+/)) return /^(query|mutation|subscription|fragment|on|type|input|enum|union|interface|implements|scalar|schema|extend|directive|true|false|null)$/.test(s.current()) ? 'keyword' : /^[A-Z]/.test(s.current()) ? 'typeName' : null;
    s.next(); return null;
  },
};
