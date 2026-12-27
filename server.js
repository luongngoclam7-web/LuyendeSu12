// Chạy: node server.js  (Node 18 trở lên, không cần cài thư viện)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const PASS = process.env.ADMIN_PASS || crypto.randomBytes(5).toString('hex');
const FILE = path.join(__dirname, 'data.json');
const uid = () => crypto.randomBytes(8).toString('hex');
const pin6 = () => String(crypto.randomInt(100000, 1000000));
const COLS = ['classes', 'students', 'questions', 'exams', 'attempts', 'courses', 'contents', 'folders', 'banks'];

// Có 2 biến UPSTASH_... thì lưu dữ liệu trên Upstash, không thì lưu vào data.json
const URL_ = process.env.UPSTASH_REDIS_REST_URL, KEY = process.env.UPSTASH_REDIS_REST_TOKEN;
async function redis(cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: 'Bearer ' + KEY }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(15000) });
  const j = await r.json(); if (!r.ok || j.error) throw Error('Upstash: ' + (j.error || r.status));
  return j.result;
}
let db = { sessions: {} };
async function load() {
  // Đọc lỗi thì dừng hẳn, để không ghi đè dữ liệu cũ bằng dữ liệu trống
  const raw = URL_ ? await redis(['GET', 'sudb']) : fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : null;
  if (raw) { db = JSON.parse(raw); db.folders ||= []; db.banks ||= []; return; }
  COLS.forEach(c => db[c] = []);
  [['Ai lãnh đạo trận Bạch Đằng năm 938?', 'Ngô Quyền', 'Lê Hoàn', 'Trần Hưng Đạo', 'Lý Thường Kiệt'],
   ['Lý Công Uẩn dời đô ra Thăng Long năm nào?', '1010', '968', '1054', '1225'],
   ['Người lãnh đạo khởi nghĩa Lam Sơn là ai?', 'Lê Lợi', 'Quang Trung', 'Mai Thúc Loan', 'Phùng Hưng'],
   ['Tuyên ngôn Độc lập được đọc vào ngày nào?', '2/9/1945', '19/8/1945', '30/4/1975', '7/5/1954'],
   ['Chiến dịch Điện Biên Phủ thắng lợi ngày nào?', '7/5/1954', '21/7/1954', '22/12/1944', '27/1/1973']
  ].forEach(([text, ...options]) => db.questions.push({ id: uid(), topic: 'Lịch sử Việt Nam', text, options, answer: 0 }));
}
async function write() {
  const json = JSON.stringify(db);
  if (URL_) return redis(['SET', 'sudb', json]);
  fs.writeFileSync(FILE + '.tmp', json); fs.renameSync(FILE + '.tmp', FILE);
}
let timer, chain = Promise.resolve();
const flush = () => chain = chain.then(write).catch(e => { console.error(e.message); save(); });
const save = () => { if (!timer) timer = setTimeout(() => { timer = null; flush(); }, 2000); };
['SIGINT', 'SIGTERM'].forEach(s => process.on(s, async () => { await flush(); process.exit(); }));

const need = (ok, msg) => { if (!ok) throw Error(msg); };
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (topic, n, mc) => shuffle(db.questions.filter(q => (!topic || q.topic === topic) && !(mc && q.type === 'tf'))).slice(0, n);
const fails = {};
function guard(key, ok, msg) {
  const f = fails[key] && Date.now() - fails[key].t < 60000 ? fails[key] : { n: 0, t: Date.now() };
  need(f.n < 8, 'Sai quá nhiều lần, hãy chờ 1 phút');
  if (!ok) { f.n++; fails[key] = f; need(false, msg); }
}
const rooms = {};
function liveView(r, sid) {
  const q = r.qs[r.i], left = q ? Math.max(0, Math.ceil(r.sec - (Date.now() - r.t0) / 1000)) : 0;
  const me = r.players[sid];
  return {
    pin: r.pin, i: r.i, total: r.qs.length, left, count: Object.keys(r.players).length,
    q: q && { text: q.text, options: q.options, answer: left ? null : q.answer },
    answered: !!me && me.last === r.i, score: me ? me.score : 0,
    top: left ? [] : Object.values(r.players).sort((a, b) => b.score - a.score).slice(0, 10).map(p => ({ name: p.name, score: p.score }))
  };
}

const nm = n => String(n ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').slice(0, 60);
const hash = (cid, p) => crypto.createHash('sha256').update(cid + p).digest('hex');
function parseText(text) {
  return String(text).normalize('NFC').split(/^\s*Câu\s*\d+\s*[:.]/im).map((block, k) => {
    const tf = k && parseTF(block); if (tf) return { no: k, ...tf };
    const options = [], head = []; let answer = -1, marks = 0;
    block.split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {
      const parts = /^\*?\s*A\s*[.)]/.test(l) ? l.split(/(?:\t|\s{2,})\s*(?=\*?\s*[BCD]\s*[.)])/) : [l];
      parts.forEach(p => {
        const m = p.trim().match(/^(\*?)\s*[A-D]\s*[.)]\s*(.+)/);
        if (m) { if (m[1]) { answer = options.length; marks++; } options.push(m[2].trim()); }
        else if (!options.length) head.push(p);
      });
    });
    return { no: k, text: head.join(' '), options, answer: marks === 1 ? answer : -1 };
  }).slice(1);
}
// Câu Đúng/Sai: các ý a) b) c) d); ý được đánh dấu (hoặc ghi (Đ)) là Đúng
function parseTF(block) {
  const options = [], head = [], answer = []; let key = '', marked = 0;
  block.split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {
    const k = l.match(/^Đáp án\s*:?\s*([ĐDS](?:[\s,;-]*[ĐDS]){3})\s*$/i);
    if (k) { key = k[1].toUpperCase().replace(/[^ĐDS]/g, ''); return; }
    const parts = /^\*?\s*a\s*\)/.test(l) ? l.split(/(?:\t|\s{2,})\s*(?=\*?\s*[bcd]\s*\))/) : [l];
    parts.forEach(p => {
      const m = p.trim().match(/^(\*?)\s*[a-d]\s*\)\s*(.+)/);
      if (m) {
        const tag = m[2].match(/\s*\((Đ|S|Đúng|Sai)\)\s*$/i);
        if (m[1] || tag) marked++;
        options.push((tag ? m[2].slice(0, tag.index) : m[2]).trim());
        answer.push(tag ? /^Đ/i.test(tag[1]) : !!m[1]);
      } else if (!options.length) head.push(p);
    });
  });
  if (options.length < 2) return null;
  return { type: 'tf', text: head.join(' '), options, answer: key ? [...key].map(c => c !== 'S') : marked ? answer : options.map(() => null) };
}
const validQ = q => q.text && q.options?.length >= 2 && (q.type === 'tf'
  ? q.options.length === 4 && q.answer?.length === 4 && q.answer.every(x => typeof x === 'boolean') && q.options.every(Boolean)
  : !!q.options[q.answer]);

const teacher = {
  importStudents({ classId, list }) {
    let added = 0, updated = 0;
    const same = (a, b) => nm(a).toLowerCase() === nm(b).toLowerCase();
    const rows = (list || []).filter(r => nm(r.name));
    need(rows.every(r => nm(r.lop) || db.classes.some(c => c.id === classId)), 'Hãy điền cột Lớp hoặc chọn lớp');
    for (const r of rows) {
      let c = nm(r.lop) ? db.classes.find(c => same(c.name, r.lop)) : db.classes.find(c => c.id === classId);
      if (!c) { c = { id: uid(), name: nm(r.lop), code: pin6() }; db.classes.push(c); }
      const name = nm(r.name), sbd = nm(r.sbd), mine = db.students.filter(s => s.classId === c.id);
      let s = sbd ? mine.find(s => s.sbd === sbd) || mine.find(s => !s.sbd && same(s.name, name)) : mine.find(s => same(s.name, name));
      if (s) updated++; else { s = { id: uid(), classId: c.id, at: Date.now() }; db.students.push(s); added++; }
      Object.assign(s, { name, sbd: sbd || s.sbd || '', phone: nm(r.phone) || s.phone || '', email: nm(r.email) || s.email || '' });
    }
    save(); return { added, updated };
  },
  parse({ text, rows }) {
    const qs = (rows || parseText(text)).map(({ type, text, options, answer, topic }) => ({ type, text, options, answer, topic }));
    need(qs.length, 'Không tìm thấy câu nào. Mỗi câu phải bắt đầu bằng "Câu 1:"');
    return { qs };
  },
  importQuestions({ text, rows, topic, exam }) {
    const all = rows || parseText(text), bad = [], good = [];
    all.forEach((q, k) => {
      if (validQ(q)) good.push({ id: uid(), type: q.type, topic: q.topic || topic || 'Chung', text: q.text, options: q.options, answer: q.answer });
      else bad.push(q.no || k + 1);
    });
    need(good.length, 'Không đọc được câu nào. Kiểm tra mẫu file và đáp án đúng');
    if (exam) {
      need(!bad.length, 'Chưa tạo đề. Cần sửa câu thứ: ' + bad.join(', '));
      need(db.classes.some(c => c.id === exam.classId), 'Hãy tạo và chọn lớp');
      db.exams.push({ ...exam, id: uid(), at: Date.now(), qs: good });
    }
    db.questions.push(...good); save();
    return { n: good.length, bad };
  },
  data: () => ({ ...db, sessions: undefined, students: db.students.map(({ secret, ...s }) => s) }),
  add({ col, item }) {
    need(['classes', 'questions', 'exams', 'courses', 'contents', 'folders', 'banks'].includes(col), 'Mục không hợp lệ');
    const x = { ...item, id: uid() };
    if (col === 'banks') { x.name = nm(x.name); need(x.name && !db.banks.some(b => b.name === x.name), 'Tên ngân hàng trống hoặc đã có'); }
    if (col === 'classes') x.code = pin6();
    if (col === 'questions') need(x.text && x.options?.length >= 2 && x.options[x.answer] !== undefined, 'Câu hỏi thiếu nội dung hoặc đáp án');
    if (col === 'exams') {
      x.at = Date.now();
      x.qs = pick(x.topic, +x.n || 10);
      need(x.qs.length, 'Ngân hàng chưa có câu hỏi phù hợp');
      need(db.classes.some(c => c.id === x.classId), 'Hãy tạo và chọn lớp');
    }
    db[col].push(x); save();
  },
  studentUpdate({ id, name, sbd, phone, email }) {
    const s = db.students.find(s => s.id === id); need(s && nm(name), 'Không tìm thấy học sinh');
    Object.assign(s, { name: nm(name), sbd: nm(sbd), phone: nm(phone), email: nm(email) }); save();
  },
  classUpdate({ id, name, year, post }) {
    const c = db.classes.find(c => c.id === id); need(c, 'Không tìm thấy lớp');
    if (name) c.name = nm(name);
    if (year) c.year = nm(year);
    if (post) (c.news ||= []).unshift({ text: String(post).slice(0, 2000), at: Date.now() });
    save();
  },
  note({ id, text }) {
    const a = db.attempts.find(a => a.id === id); need(a, 'Không tìm thấy bài làm');
    a.note = String(text || '').slice(0, 500); save();
  },
  redo({ id }) {
    const a = db.attempts.find(a => a.id === id); need(a, 'Không tìm thấy bài làm');
    // giữ lại số lần đã thi
    a.redo = true; save();
  },
  examUpdate({ ids, title, folder, closed, minutes }) {
    db.exams.filter(e => ids?.includes(e.id)).forEach(e => {
      if (title) e.title = String(title).slice(0, 150);
      if (folder !== undefined) e.folder = folder;
      if (closed !== undefined) e.closed = !!closed;
      if (+minutes > 0) e.minutes = +minutes;
    });
    save();
  },
  examClasses({ id, add, remove }) {
    const e = db.exams.find(e => e.id === id); need(e, 'Không tìm thấy đề');
    let l = [e.classId, ...(e.more || [])];
    if (add) { need(db.classes.some(c => c.id === add), 'Không tìm thấy lớp'); if (!l.includes(add)) l.push(add); }
    if (remove) l = l.filter(x => x !== remove);
    need(l.length, 'Đề phải được giao cho ít nhất một lớp');
    [e.classId, ...e.more] = l; save();
  },
  del({ col, id }) {
    need(COLS.includes(col), 'Mục không hợp lệ');
    if (col === 'classes') db.students = db.students.filter(s => s.classId !== id);
    if (col === 'folders') db.exams.forEach(e => { if (e.folder === id) e.folder = ''; });
    db[col] = db[col].filter(x => x.id !== id); save();
  },
  liveNew({ topic, n, sec }) {
    const qs = pick(topic, +n || 10, true); need(qs.length, 'Không có câu hỏi');
    let pin; do pin = pin6(); while (rooms[pin]);
    rooms[pin] = { pin, qs, sec: Math.max(5, +sec || 20), i: -1, t0: 0, players: {} };
    return liveView(rooms[pin]);
  },
  liveState({ pin }) { need(rooms[pin], 'Phòng đã đóng'); return liveView(rooms[pin]); },
  liveNext({ pin }) {
    const r = rooms[pin]; need(r, 'Phòng đã đóng');
    if (r.i < r.qs.length) { r.i++; r.t0 = Date.now(); }
    return liveView(r);
  }
};

const hits = (q, ans) => q.answer.filter((x, i) => ans?.[i] === x).length;
const student = {
  home(_, me) {
    const mine = x => !x.classId || x.classId === me.classId || x.more?.includes(me.classId);
    return {
      name: me.name,
      news: db.classes.find(c => c.id === me.classId)?.news || [],
      exams: db.exams.filter(mine).map(e => {
        const a = db.attempts.find(a => a.exam === e.id && a.student === me.id);
        return { id: e.id, title: e.title, type: e.type, closed: e.closed, minutes: e.minutes, n: e.qs.length, done: !!a?.done && !a.redo, score: a?.redo ? undefined : a?.score, note: a?.note };
      }),
      courses: db.courses.filter(mine), contents: db.contents.filter(mine)
    };
  },
  start({ id }, me) {
    const e = db.exams.find(e => e.id === id && (e.classId === me.classId || e.more?.includes(me.classId))); need(e, 'Không tìm thấy đề');
    let a = db.attempts.find(a => a.exam === id && a.student === me.id);
    need(!e.closed || (a && !a.done), 'Đề đã đóng');
    let n = a?.n || 1;
    if (a && (a.done || a.redo)) {
      need(a.redo || e.type === 'homework', 'Bạn đã nộp đề thi này');
      db.attempts = db.attempts.filter(x => x !== a); a = null; n++;
    }
    if (!a) { a = { id: uid(), n, exam: id, student: me.id, order: [false, true].flatMap(t => shuffle(e.qs.filter(q => (q.type === 'tf') === t).map(q => q.id))), start: Date.now() }; db.attempts.push(a); save(); }
    return {
      id, title: e.title,
      left: e.type === 'exam' ? Math.max(0, Math.round(e.minutes * 60 - (Date.now() - a.start) / 1000)) : null,
      qs: a.order.map(i => e.qs.find(q => q.id === i)).map(({ id, type, text, options }) => ({ id, type, text, options }))
    };
  },
  submit({ id, answers = {}, away }, me) {
    const e = db.exams.find(e => e.id === id), a = db.attempts.find(a => a.exam === id && a.student === me.id);
    need(e && a, 'Chưa bắt đầu làm bài');
    if (!a.done) {
      // Phần I: 0,25 điểm/câu. Phần II: đúng 1-4 ý được 0,1; 0,25; 0,5; 1 điểm. Quy về thang 10
      let got = 0, max = 0;
      const p = e.pts || {}, mc = +p.mc > 0 ? +p.mc : 0.25, tfp = +p.tf > 0 ? +p.tf : 1, pct = p.pct || [10, 25, 50, 100];
      e.qs.forEach(q => {
        if (q.type === 'tf') { max += tfp; got += tfp * ([0, ...pct][hits(q, answers[q.id])] || 0) / 100; }
        else { max += mc; if (answers[q.id] === q.answer) got += mc; }
      });
      Object.assign(a, { done: Date.now(), answers, away: +away || 0, score: Math.round(got / max * 1000) / 100,
        late: e.type === 'exam' && Date.now() - a.start > (e.minutes * 60 + 60) * 1000 });
      save();
    }
    return { score: a.score, review: e.type === 'homework' ? e.qs.map(q => q.type === 'tf'
      ? { text: q.text, right: q.options.map((o, i) => 'abcd'[i] + ') ' + (q.answer[i] ? 'Đúng' : 'Sai')).join(', ') + ` (bạn đúng ${hits(q, a.answers[q.id])}/4 ý)`, ok: hits(q, a.answers[q.id]) === 4 }
      : { text: q.text, right: q.options[q.answer], ok: a.answers[q.id] === q.answer }) : null };
  },
  liveJoin({ pin }, me) {
    const r = rooms[pin]; need(r, 'Mã phòng không đúng');
    r.players[me.id] ||= { name: me.name, score: 0, last: -1 };
    return liveView(r, me.id);
  },
  liveState({ pin }, me) { need(rooms[pin], 'Phòng đã đóng'); return liveView(rooms[pin], me.id); },
  liveAns({ pin, i, choice }, me) {
    const r = rooms[pin], p = r?.players[me.id]; need(p, 'Bạn chưa vào phòng');
    const left = r.sec - (Date.now() - r.t0) / 1000;
    if (i === r.i && r.qs[i] && p.last !== i && left > 0) {
      p.last = i;
      if (choice === r.qs[i].answer) p.score += 500 + Math.round(500 * left / r.sec);
    }
    return liveView(r, me.id);
  }
};

function handle(b, ip) {
  if (b.a === 'login') {
    guard('gv' + ip, b.pass === PASS, 'Sai mật khẩu');
    const token = uid(); db.sessions[token] = { role: 'teacher' }; save(); return { token, role: 'teacher' };
  }
  if (b.a === 'join') {
    const c = db.classes.find(c => c.code === String(b.code).trim()); need(c, 'Mã lớp không đúng');
    const name = nm(b.name), sbd = nm(b.sbd); need(name && sbd, 'Nhập họ tên và số báo danh');
    const mine = db.students.filter(s => s.classId === c.id), found = mine.filter(s => nm(s.name).toLowerCase() === name.toLowerCase());
    let s = found.find(s => s.sbd === sbd) || found.find(s => !s.sbd);
    const taken = mine.some(x => x !== s && x.sbd === sbd);
    guard(c.id + name.toLowerCase(), !taken && (s || !found.length), 'Số báo danh không đúng');
    if (!s) { s = { id: uid(), classId: c.id, name, at: Date.now() }; db.students.push(s); }
    if (!s.sbd) { s.sbd = sbd; save(); }
    const token = uid(); db.sessions[token] = { role: 'student', id: s.id }; save(); return { token, role: 'student' };
  }
  const ses = db.sessions[b.token];
  const me = ses?.role === 'student' && db.students.find(s => s.id === ses.id);
  need(ses && (ses.role === 'teacher' || me), 'Hãy đăng nhập lại');
  const set = me ? student : teacher;
  need(Object.hasOwn(set, b.a), 'Không có quyền');
  return set[b.a](b, me) || {};
}

load().then(() => http.createServer((req, res) => {
  if (req.method !== 'POST') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
  }
  const chunks = []; let size = 0;
  req.on('data', d => { size += d.length; if (size > 1e6) req.destroy(); else chunks.push(d); });
  req.on('end', () => {
    let code = 200, out;
    try { out = handle(JSON.parse(Buffer.concat(chunks)), req.socket.remoteAddress); }
    catch (e) { code = 400; out = { error: e.message }; }
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(out));
  });
}).listen(PORT, () => console.log(`Mở http://localhost:${PORT}\nMật khẩu giáo viên: ${PASS}`)))
  .catch(e => { console.error(e.message); process.exit(1); });
