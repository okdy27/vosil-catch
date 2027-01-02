const $ = (id) => document.getElementById(id);
const LABEL = { queued: "Antre", signed: "Dikirim", paid: "Berhasil", failed: "Gagal" };
let token = "";
try { token = sessionStorage.getItem("admin") || ""; } catch {}

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  node.textContent = text ?? "";
  if (className) node.className = className;
  return node;
};
const card = (label, value) => {
  const node = el("div", label, "card");
  node.append(el("b", value));
  return node;
};
const number = (n) => Number(n).toLocaleString("id-ID", { maximumFractionDigits: 6 });

async function load() {
  if (!token) return;
  try {
    const res = await fetch("/api/admin/claims", { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401) {
      token = "";
      $("status").textContent = "Token salah, atau ADMIN_TOKEN belum dipasang di server.";
      return;
    }
    if (!res.ok) throw new Error(res.status);
    render(await res.json());
    try { sessionStorage.setItem("admin", token); } catch {}
    $("form").hidden = true;
    $("status").textContent = `Diperbarui ${new Date().toLocaleTimeString("id-ID")} (otomatis tiap 15 detik)`;
  } catch {
    $("status").textContent = "Gagal memuat, dicoba lagi.";
  }
}

function render(data) {
  const w = data.wallet;
  const cards = [card("Hadiah", data.enabled ? "AKTIF" : "MATI")];
  if (!w) cards.push(card("Dompet hadiah", "Belum dipasang"));
  else {
    if (w.address) cards.push(card("Dompet hadiah", w.address));
    if (w.error) cards.push(card("Perhatian", w.error));
    else cards.push(card("Saldo VOS", number(w.vos)), card("Saldo ETH (gas)", number(w.eth)));
  }
  cards.push(card("Klaim hari ini", `${number(data.today.vos)} / ${number(data.today.budget)} VOS`));
  for (const t of data.totals) cards.push(card(LABEL[t.status] || t.status, `${t.count} klaim · ${number(t.vos)} VOS`));
  $("cards").replaceChildren(...cards);

  $("rows").replaceChildren(...data.claims.map((c) => {
    const row = document.createElement("tr");
    const last = el("td", c.error || "");
    if (c.tx_hash) {
      const link = el("a", `${c.tx_hash.slice(0, 10)}…`);
      link.href = `https://worldscan.org/tx/${encodeURIComponent(c.tx_hash)}`;
      link.target = "_blank";
      link.rel = "noreferrer";
      last.replaceChildren(link);
    }
    row.append(
      el("td", c.id),
      el("td", new Date(c.created_at * 1000).toLocaleString("id-ID")),
      el("td", c.nickname || c.username || "-"),
      el("td", `${c.address.slice(0, 6)}…${c.address.slice(-4)}`),
      el("td", number(c.vos)),
      el("td", LABEL[c.status] || c.status, c.status),
      last,
    );
    return row;
  }));
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  token = $("token").value.trim();
  load();
});
setInterval(load, 15000);
load();
