// Reemplaza Twitch (tmi.js) y las IA por versiones falsas, para probar el bot sin conectarse a nada.
const Module = require('module');
const EventEmitter = require('events');
const clients = [];
class Client extends EventEmitter {
  constructor(o) { super(); this.ch = (o.channels || []).map(c => '#' + String(c).replace('#', '')); this.userstate = {}; clients.push(this); }
  async connect() { return ['x', 1]; }
  async disconnect() { return ['x', 1]; }
  getChannels() { return this.ch; }
  async join(c) { this.ch.push('#' + c.replace('#', '')); process.send?.({ join: c.replace('#', '') }); }
  async part(c) { this.ch = this.ch.filter(x => x !== '#' + c.replace('#', '')); process.send?.({ part: c }); }
  async say(ch, msg) { process.send?.({ say: msg, ch }); }
  readyState() { return 'OPEN'; }
  isMod() { return false; }
}
let iaDice = 'hola'; // las pruebas pueden cambiar lo que responde la IA
class IA { constructor() { const f = async () => (process.send?.({ iaCall: 1 }), { choices: [{ message: { content: iaDice } }], content: [{ type: 'text', text: iaDice }] }); this.chat = { completions: { create: f } }; this.messages = { create: f }; } }
const real = Module._load;
Module._load = function (name, ...rest) {
  if (name === 'tmi.js') return { Client, client: Client };
  if (name === 'groq-sdk' || name === '@anthropic-ai/sdk') return IA;
  return real.call(this, name, ...rest);
};
process.on('message', (m) => {
  if (m.ia) iaDice = m.ia;
  if (m.chat) clients[0].emit('message', '#' + m.ch, { username: m.user, 'display-name': m.user, badges: m.badges || {}, 'user-id': '9', id: String(Math.random()), mod: !!m.mod }, m.chat, false);
});
