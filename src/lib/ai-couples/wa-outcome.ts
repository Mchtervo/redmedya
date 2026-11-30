/**
 * YAZIŞMA DEĞERLENDİRMESİ — "bu iş bitti mi, devam mı?"
 *
 * Sorun: takip kuralları sadece "kim, ne zaman yazdı"ya bakıyordu; NE yazıldığına bakmıyordu.
 * Müşteri "çekim İstanbul'da" dedi, sahibi "biz Ankara'dayız" yazdı → konuşma bitti; ama sistem sahibinin
 * mesajını yeni bir takip başlangıcı sayıp hatırlatma attı ve aradı.
 *
 * Çözüm: müşteri ya da sahibi yazdıktan birkaç dakika sonra yazışmanın sonu okunur ve karar verilir:
 *   devam  → normal takip sürer
 *   kapat  → iş olmayacağı NET (hizmet verilmeyen şehir, müşteri vazgeçti, sahibi kapattı) → takip ve aramalar durur
 *   bekle  → müşteri belirli bir süre istedi ("şubatta döneriz") → takip o tarihe ertelenir
 * Emin değilse her zaman "devam". Her kapatma / erteleme sahibine Telegram'dan bildirilir (panelden geri alınabilir).
 */
import { isAiOff, readAutomation } from "@/lib/ai-couples/automation";
import { readIntegrations } from "@/lib/ai-couples/integrations";
import { getCouple, mutateCouple, readCouples } from "@/lib/ai-couples/store";
import { docNote, isDelivered } from "@/lib/ai-couples/doc-note";
import { historyForAgent } from "@/lib/ai-couples/journey";
import { cancelPendingDrafts } from "@/lib/ai-couples/wa-drafts";
import { displayPhone } from "@/lib/ai-couples/rules";
import { sendTelegramMessage } from "@/lib/lead-notify";
import type { AiCouple } from "@/types/ai-couples";

const MODEL = "claude-sonnet-5-5";
const DAY = 86_400_000;
/** Asistanın kapattığı kayıt bu işaretle tanınır (müşteri tekrar ilgiyle yazarsa yeniden açılır) */
export const OUTCOME_MARK = "Asistan değerlendirmesi";

type Verdict = { karar: "devam" | "kapat" | "bekle"; sebep: string; gun?: number };

const eligible = (c: AiCouple) =>
  c.sourceRef !== "test" && !c.contactLocked && c.status !== "won" && c.status !== "lost" && c.messages.some((m) => m.direction === "in");

const lastMsgAt = (c: AiCouple) => c.messages.filter(isDelivered).at(-1)?.at ?? "";

async function judge(c: AiCouple): Promise<Verdict | null> {
  const { anthropicKey } = await readIntegrations();
  if (!anthropicKey) return null;
  const msgs = c.messages.filter((m) => isDelivered(m) && (m.channel === "whatsapp" || m.channel === "instagram"));
  if (!msgs.length) return null;
  const convo = msgs
    .slice(-16)
    .map((m) => {
      const who = m.direction === "in" ? "MÜŞTERİ" : m.kind === "reply" ? "SAHİBİ (işletme sahibi elle yazdı)" : "OTOMATİK MESAJ (sistem)";
      const t = new Date(m.at).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
      return `[${t}] ${who}: ${docNote(m.text).replace(/\s+/g, " ").slice(0, 500)}`;
    })
    .join("\n");
  const today = new Date().toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul", day: "numeric", month: "long", year: "numeric" });
  const task = `RED MEDIA: Ankara'da düğün / nişan / nikah / kına fotoğrafı ve videosu çeken stüdyo. SADECE Ankara ve ilçelerinde çekim yapar; şehir dışı çekim YAPMAZ.
Aşağıda bir müşteriyle yazışmanın sonu var. Görevin: bu müşteriye otomatik hatırlatma mesajı atmaya ve onu aramaya DEVAM edilmeli mi, karar vermek.

Karar seçenekleri:
- "kapat": iş olmayacağı NET. Örnekler: çekim Ankara dışında (ör. İstanbul'da) ve biz yapamıyoruz / sahibi "biz Ankara'dayız", "maalesef yapamıyoruz", "o tarihte doluyuz" gibi olumsuz cevap verdi ve müşteri başka bir şey istemedi; müşteri vazgeçti, başka fotoğrafçıyla anlaştı, düğün iptal oldu / ertelendi (tarihsiz), bütçesinin yetmediğini kesin söyledi; müşteri yanlış yere yazmış (bizim yapmadığımız bir iş arıyor: salon, organizasyon, davetiye…) ve çekimle ilgilenmedi; sahibi konuşmayı açıkça kapattı.
- "bekle": müşteri ilgili ama BELİRLİ bir zaman istedi ("şubatta döneriz", "maaşı alınca", "2 hafta sonra", "bayramdan sonra"). "gun" alanına bugünden kaç gün sonra tekrar yazılacağını yaz (1-90).
- "devam": yukarıdakiler NET değilse. Fiyat soran, düşünen, cevap vermeyen, "eşime sorayım" diyen, pazarlık yapan müşteri "devam"dır. Sahibinin sıradan cevapları (fiyat verdi, soru cevapladı, teşekkür etti) konuşmayı kapatmaz.
ÇOK ÖNEMLİ: Emin değilsen "devam" de. Yanlışlıkla kapatmak bir müşteriyi kaybettirir. Ama iş olmayacağı açıkken "devam" demek de müşteriyi rahatsız eder — sahibinin son yazdığını ve müşterinin ona ne dediğini dikkatle oku. OTOMATİK MESAJ satırları sistemin kendi hatırlatmalarıdır; onlar karar için kanıt DEĞİLDİR.

Bugün: ${today}
Müşteri: ${c.name}${c.weddingDate ? `, kayıtlı tarih ${c.weddingDate}` : ""}${c.city ? `, şehir: ${c.city}` : ""}
Telefon / geçmiş özeti: ${historyForAgent(c).slice(0, 1200)}

YAZIŞMA (eskiden yeniye):
${convo}

Sadece şu JSON'u yaz: {"karar":"devam|kapat|bekle","sebep":"sahibi için tek kısa cümle","gun":0}`;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": anthropicKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 1200, output_config: { effort: "low" }, messages: [{ role: "user", content: task }] }),
    signal: AbortSignal.timeout(45_000),
  }).catch(() => null);
  if (!res?.ok) return null;
  const j = (await res.json().catch(() => null)) as { content?: { type: string; text?: string }[] } | null;
  const raw = (j?.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as { karar?: unknown; sebep?: unknown; gun?: unknown };
    const karar = o.karar === "kapat" || o.karar === "bekle" ? o.karar : "devam";
    const gun = Math.round(Number(o.gun));
    return { karar, sebep: typeof o.sebep === "string" ? o.sebep.replace(/\s+/g, " ").slice(0, 220) : "", gun: Number.isFinite(gun) ? Math.min(90, Math.max(1, gun)) : undefined };
  } catch {
    return null;
  }
}

/** Tek çifti değerlendir ve kararı uygula. Döner: uygulanan karar (değerlendirilemediyse null) */
export async function assessOutcome(coupleId: string, opts: { dry?: boolean } = {}): Promise<(Verdict & { name: string }) | null> {
  if (isAiOff(await readAutomation())) return null; // yapay zekâ tamamen kapalı
  const c = await getCouple(coupleId);
  if (!c || !eligible(c)) return null;
  const seen = lastMsgAt(c);
  const v = await judge(c);
  if (!v) return null;
  if (opts.dry) return { ...v, name: c.name };
  const now = new Date();
  await mutateCouple(coupleId, (x) => {
    // Değerlendirme sürerken yeni mesaj geldiyse kararı uygulama (bir sonraki turda yeniden bakılır)
    if (lastMsgAt(x) !== seen || !eligible(x)) return x;
    const base = { ...x, outcomeCheckedAt: seen, updatedAt: now.toISOString() };
    if (v.karar === "kapat") {
      return { ...base, status: "lost" as const, grade: "cold" as const, followUpAt: undefined, callbackRequested: false, callbackAt: undefined,
        timeline: [...x.timeline, { at: now.toISOString(), type: "lost", text: `${OUTCOME_MARK}: ${v.sebep || "iş olmayacak"} — takip ve aramalar durduruldu` }] };
    }
    if (v.karar === "bekle" && v.gun) {
      const at = new Date(now.getTime() + v.gun * DAY).toISOString();
      return { ...base, status: "thinking" as const, followUpAt: at, followUpSentAt: undefined, callbackRequested: false, callbackAt: undefined,
        timeline: [...x.timeline, { at: now.toISOString(), type: "thinking", text: `${OUTCOME_MARK}: ${v.sebep || "müşteri zaman istedi"} — takip ${v.gun} gün sonraya ertelendi` }] };
    }
    return base;
  });
  const after = await getCouple(coupleId);
  if (!after || after.outcomeCheckedAt !== seen) return null; // araya mesaj girdi, uygulanmadı
  if (v.karar === "kapat" && after.status === "lost") {
    await cancelPendingDrafts(coupleId).catch(() => 0);
    await sendTelegramMessage(`🛑 TAKİP DURDURULDU — ${c.name} (${displayPhone(c.phone)})\n📝 ${v.sebep}\nBu müşteriye artık otomatik mesaj gitmeyecek, aranmayacak.\nYanlışsa panelden durumunu değiştirin; müşteri tekrar ilgiyle yazarsa kendiliğinden açılır.`).catch(() => false);
  } else if (v.karar === "bekle" && v.gun) {
    await sendTelegramMessage(`⏳ TAKİP ERTELENDİ — ${c.name} (${displayPhone(c.phone)})\n📝 ${v.sebep}\n${v.gun} gün sonra tekrar hatırlatılacak; o zamana kadar mesaj / arama yok.`).catch(() => false);
  }
  return { ...v, name: c.name };
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Mesaj kaydından çağrılır: 3 dakika sonra (art arda yazılanlar bitsin) değerlendir */
export function scheduleOutcomeCheck(coupleId: string): void {
  const old = timers.get(coupleId);
  if (old) clearTimeout(old);
  timers.set(
    coupleId,
    setTimeout(() => {
      timers.delete(coupleId);
      void assessOutcome(coupleId).catch((e) => console.error("[wa-outcome]", e));
    }, 3 * 60_000),
  );
  if (timers.size > 300) timers.clear();
}

let sweeping = false;
/**
 * Güvenlik ağı (15 dakikada bir, kuyrukla birlikte): son 10 günde yazışması olan ve son mesajından beri
 * değerlendirilmemiş çiftleri sırayla değerlendirir (sunucu yeniden başlasa da hiçbiri atlanmaz).
 * Önce sahibinin elle yazdığı yazışmalar. Turda en fazla `limit` çift.
 */
export async function sweepOutcomes(limit = 6): Promise<string[]> {
  if (sweeping) return [];
  sweeping = true;
  try {
    const now = Date.now();
    const todo = (await readCouples())
      .filter(eligible)
      .filter((c) => {
        const at = lastMsgAt(c);
        if (!at || c.outcomeCheckedAt === at) return false;
        const age = now - Date.parse(at);
        return age > 5 * 60_000 && age < 10 * DAY;
      })
      .sort((a, b) => {
        const own = (c: AiCouple) => (c.messages.some((m) => m.direction === "out" && m.kind === "reply" && isDelivered(m)) ? 0 : 1);
        return own(a) - own(b) || lastMsgAt(b).localeCompare(lastMsgAt(a));
      })
      .slice(0, limit);
    const out: string[] = [];
    for (const c of todo) {
      const r = await assessOutcome(c.id).catch(() => null);
      if (r && r.karar !== "devam") out.push(`${r.name}: ${r.karar} — ${r.sebep}`);
    }
    return out;
  } finally {
    sweeping = false;
  }
}
