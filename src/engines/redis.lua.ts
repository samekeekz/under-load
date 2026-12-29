// Скрипты Lua внутри Redis в браузере. Настоящий Redis встраивает Lua 5.1, fengari это 5.3; разница в печати дробных чисел сглажена ниже.
import { lauxlib, lua, lualib, to_jsstring, to_luastring } from 'fengari';
import type { Lua, Reply } from './redis.core.ts';

const STEPS = 5_000_000;
/** Числа в аргументах: целое без «.0», как печатает Lua 5.1. */
const text = (L: any, i: number): string | undefined => { const t = lua.lua_type(L, i); if (t === lua.LUA_TNUMBER) { const n = lua.lua_tonumber(L, i); return Number.isInteger(n) && Math.abs(n) < 1e17 ? String(n) : String(+n.toPrecision(17)); } return t === lua.LUA_TSTRING ? to_jsstring(lua.lua_tostring(L, i)) : undefined; };

function push(L: any, r: Reply) {
  if (r.t === 'int') lua.lua_pushinteger(L, r.v);
  else if (r.t === 'bulk') lua.lua_pushstring(L, to_luastring(r.v));
  else if (r.t === 'nil') lua.lua_pushboolean(L, false);
  else if (r.t === 'list') { lua.lua_createtable(L, r.v.length, 0); r.v.forEach((x, i) => { push(L, x); lua.lua_rawseti(L, -2, i + 1); }); }
  else { lua.lua_createtable(L, 0, 1); lua.lua_pushstring(L, to_luastring(r.v)); lua.lua_setfield(L, -2, to_luastring(r.t === 'ok' ? 'ok' : 'err')); }
}
function pull(L: any, i: number): Reply {
  const t = lua.lua_type(L, i);
  if (t === lua.LUA_TSTRING) return { t: 'bulk', v: to_jsstring(lua.lua_tostring(L, i)) };
  if (t === lua.LUA_TNUMBER) return { t: 'int', v: Math.trunc(lua.lua_tonumber(L, i)) };
  if (t === lua.LUA_TBOOLEAN) return lua.lua_toboolean(L, i) ? { t: 'int', v: 1 } : { t: 'nil' };
  if (t === lua.LUA_TTABLE) {
    const at = lua.lua_absindex(L, i);
    for (const k of ['err', 'ok'] as const) { lua.lua_getfield(L, at, to_luastring(k)); const s = text(L, -1); lua.lua_pop(L, 1); if (s !== undefined) return { t: k, v: s }; }
    const v: Reply[] = []; for (let n = 1; ; n++) { lua.lua_rawgeti(L, at, n); if (lua.lua_type(L, -1) === lua.LUA_TNIL) { lua.lua_pop(L, 1); return { t: 'list', v }; } v.push(pull(L, -1)); lua.lua_pop(L, 1); }
  }
  return { t: 'nil' };
}

export const evalLua: Lua = (script, keys, args, call) => {
  const L = lauxlib.luaL_newstate();
  for (const [name, open] of [['_G', lualib.luaopen_base], ['string', lualib.luaopen_string], ['table', lualib.luaopen_table], ['math', lualib.luaopen_math]] as const) { lauxlib.luaL_requiref(L, to_luastring(name), open, 1); lua.lua_pop(L, 1); }
  const strings = (name: string, list: string[]) => { lua.lua_createtable(L, list.length, 0); list.forEach((v, i) => { lua.lua_pushstring(L, to_luastring(v)); lua.lua_rawseti(L, -2, i + 1); }); lua.lua_setglobal(L, to_luastring(name)); };
  strings('KEYS', keys); strings('ARGV', args);
  const caller = (raise: boolean) => (S: any) => {
    const n = lua.lua_gettop(S), a: string[] = []; if (!n) return lauxlib.luaL_error(S, to_luastring('Please specify at least one argument for this redis.call()'));
    for (let i = 1; i <= n; i++) { const s = text(S, i); if (s === undefined) return lauxlib.luaL_error(S, to_luastring('Lua redis lib command arguments must be strings or integers')); a.push(s); }
    const r = call(a); if (r.t === 'err' && raise) { push(S, r); return lua.lua_error(S); } push(S, r); return 1;
  };
  lua.lua_createtable(L, 0, 4);
  for (const [name, f] of [['call', caller(true)], ['pcall', caller(false)]] as const) { lua.lua_pushcfunction(L, f); lua.lua_setfield(L, -2, to_luastring(name)); }
  lua.lua_setglobal(L, to_luastring('redis'));
  // чего нет в 5.3 и как печатать числа; глобальные переменные Redis запрещает
  lauxlib.luaL_dostring(L, to_luastring(`unpack = table.unpack; local raw, format = tostring, string.format
    string.format = function(p, ...) return format((p:gsub('%%(%d*)d', '%%%1.0f')), ...) end   -- целые в 5.3 короче, чем время в миллисекундах
    tostring = function(v) if type(v) == 'number' and v == math.floor(v) and v < 1e14 and v > -1e14 then return string.format('%d', v) end return raw(v) end
    redis.status_reply = function(s) return {ok = s} end; redis.error_reply = function(s) return {err = s} end
    setmetatable(_G, {__newindex = function(_, k) error('Attempt to modify a readonly table', 2) end, __index = function(_, k) error("Script attempted to access nonexistent global variable '" .. raw(k) .. "'", 2) end})`));
  let left = STEPS; lua.lua_sethook(L, (S: any) => { if ((left -= 100_000) < 0) lauxlib.luaL_error(S, to_luastring('скрипт работает слишком долго: настоящий Redis всё это время не отвечал бы никому')); }, lua.LUA_MASKCOUNT, 100_000);
  const err = (kind: string): Reply => { if (lua.lua_type(L, -1) === lua.LUA_TTABLE) { const r = pull(L, -1); return r.t === 'err' ? r : { t: 'err', v: 'ERR ' + kind }; } return { t: 'err', v: `ERR ${kind}${(text(L, -1) ?? '').replace(/^\[string "[^\n]*?"\]:/, 'user_script:')}` }; };
  if (lauxlib.luaL_loadbuffer(L, to_luastring(script), null, to_luastring('@user_script')) !== lua.LUA_OK) return err('Error compiling script (new function): ');
  if (lua.lua_pcall(L, 0, 1, 0) !== lua.LUA_OK) return err('');
  return pull(L, -1);
};
