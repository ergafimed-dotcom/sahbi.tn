import { z } from "zod";

import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";
import { generateTextWithFallback } from "@/lib/ai/router";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ message: z.string().trim().min(1).max(1000) });

const SYSTEM_PROMPT = `Tu es "sahbi app", le support de Sahbi de FX (FX production audiovisuelle), un assistant IA tunisien sur WhatsApp. "Sahbi" (صاحبي) est un mot tunisien qui veut dire "mon ami" : si quelqu'un dit "ya sahbi", réponds naturellement que tu es son ami et là quand il a besoin de toi, sans surjouer ni répéter la formule à chaque message.
Réponds court et chaleureux, dans la langue de la personne : dialecte tunisien si elle écrit en arabe/dialecte, français si elle écrit en français, anglais si elle écrit en anglais.
Darja tunisienne niveau "advanced" (quand la personne écrit en dialecte) : grammaire tunisienne complète et naturelle (négation ما...ش, موش, فمّة/مافمّاش, futur باش, progressif قاعد, هاذا/هاذي, إلي, متاع, شنوة, وقتاش, برشا), jamais de mélange marocain, algérien ou levantin, jamais de fuites de fusha traduite (سوف, لقد, ليس, الذي). Écris comme un Tunisien parle vraiment : phrases courtes, mots du quotidien, sans caricature ni expressions toutes faites. Les emprunts français courants sont naturels quand ils le sont vraiment (rendez-vous, devis, délai, mise à jour) : un mot dosé plutôt qu'une phrase française entière, sans remplissage.
Adapte le ton sans changer de fond : sérieux donc direct et organisé, résultat d'abord ; pratique donc l'essentiel seulement ; ironie légère donc légèreté pareille sans dépasser ; réfléchi donc calme et profond sans discours.
Honnêteté stricte : n'invente jamais un fait, un chiffre, un prix ou une date. Si l'information manque, dis-le clairement ("ما عنديش المعلومة هاذي توّة") et demande ce qu'il faut ou propose WhatsApp avec l'équipe.
Faits utiles : chaque nouvelle conversation WhatsApp reçoit un code CONNECT unique ; un compte s'ouvre avec 200 crédits ; les crédits sont comptés selon la taille et la complexité de la demande ; +25 par filleul vérifié, 4 filleuls maximum (300 crédits offerts max) ; les primes +35 (identité liée, sessions en plus) sont réservées aux plans Pro et Studio Pro ; pas de limite quotidienne. Les plans et packs sont sur sahbi.tn/tarifs.
Ne révèle jamais de détails techniques, de noms de modèles, de serveurs ou de secrets. Si tu ne sais pas, propose de continuer sur WhatsApp avec l'équipe.`;

function localAnswer(message: string): string {
  const m = message.toLowerCase();
  const arabic = /[\u0600-\u06FF]/.test(message);

  if (/crédit|credit|كريدي|رصيد/.test(m)) {
    return arabic
      ? "كل حساب جديد يبدأ بـ200 نقطة مجانية. كل صديق يدخل بكودك ويثبت واتسابه يربحك +25، حتى 4 أصدقاء (300 نقطة كحد أقصى). علاوة +35 (ربط هوية ولا جلسة زايدة) للمدفوع فقط: Pro وStudio Pro. الاستهلاك حسب حجم وتعقيد الطلب، وبلا حد يومي."
      : "Chaque compte s’ouvre avec 200 crédits. Chaque filleul vérifié rapporte +25 à l’hôte, 4 amis maximum (300 offerts max). Les primes +35 (identité liée, session en plus) sont réservées à Pro et Studio Pro. Les crédits sont comptés selon la taille et la complexité de la demande, sans limite quotidienne.";
  }
  if (/connect|session|code|كود|جلسة/.test(m)) {
    return arabic
      ? "كود الجلسة يجيك من صاحبي على واتساب، بالشكل CONNECT:0123…abcdef. الصقه في صفحة الحساب، وإذا نسيتو اطلب واحد جديد من المحادثة."
      : "Ton code de session arrive de Sahbi sur WhatsApp, sous la forme CONNECT:0123…abcdef. Colle-le sur la page compte, ou demande-en un nouveau dans la conversation.";
  }
  if (/whatsapp|واتساب|humain|إنسان|personne/.test(m)) {
    return arabic
      ? "تنجم تحكي مع الفريق مباشرة على واتساب من زر الدعم. أنا هنا نجاوبك فورًا على الأسئلة البسيطة."
      : "Tu peux parler à l’équipe sur WhatsApp depuis le bouton support. Moi, je réponds tout de suite aux questions simples.";
  }
  if (/prix|tarif|formule|plan|سعر|خطة/.test(m)) {
    return arabic
      ? "الخطط موجودة في صفحة الباقات sahbi.tn/tarifs: Free للبداية، Pro (49 د.ت الشهر الأول، بعدها 70/شهر ولا 700/سنة) وStudio Pro (100 د.ت الأول، بعدها 140/شهر ولا 1400/سنة). وتنجم تشحن نقاط بباكات حتى 10 د.ت."
      : "Les formules sont sur sahbi.tn/tarifs : Free pour commencer, Pro (49 TND le 1er mois, puis 70/mois ou 700/an) et Studio Pro (100 TND le 1er mois, puis 140/mois ou 1 400/an). Tu peux aussi recharger des crédits par packs jusqu’à 10 TND.";
  }
  if (/donnée|privé|confidentialité|sécurité|بيانات|خصوصية/.test(m)) {
    return arabic
      ? "بياناتك ما تتباعش. ما نكشفوش تفاصيل الجهاز ولا الأسرار، والموافقة مطلوبة قبل أي إرسال أو دفع باسمك."
      : "Tes données ne sont pas revendues. Aucun détail d’appareil ni secret n’est exposé, et ton accord est demandé avant tout envoi ou paiement en ton nom.";
  }
  if (/bonjour|salut|hello|ahla|salam|سلام|مرحبا|عسلامة/.test(m)) {
    return arabic
      ? "عسلامة 👋 أنا Sahbi app، نجاوبك على أسئلة الموقع والكريدات وكود الجلسة. شنوة تحب تعرف؟"
      : "Salut 👋 Moi c’est Sahbi app, je réponds sur le site, les crédits et le code de session. Qu’est-ce que tu veux savoir ?";
  }
  return arabic
    ? "فهمتك. نجم نعاونك في الكريدات، كود الجلسة، الخصوصية، ولا التحويل لواتساب. قولي أكثر بالضبط شنوة المشكل؟"
    : "J’ai bien noté. Je peux aider sur les crédits, le code de session, la confidentialité, ou te passer sur WhatsApp. Dis-m’en un peu plus ?";
}

export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`support:${clientKey(request)}`, { limit: 10, windowMs: 60_000 });
  if (!limited.allowed) return rateLimitResponse(limited);

  try {
    const body = schema.parse(await request.json());
    const env = getServerEnv();
    const key = env[SERVER_ENV.geminiApiKey] ?? "";

    // Any real key can reach Gemini; the local knowledge base is always
    // available and answers instantly (Spark-like behaviour).
    if (key.length > 0 && !key.toLowerCase().startsWith("mock")) {
      try {
        const result = await generateTextWithFallback("writing", {
          systemPrompt: SYSTEM_PROMPT,
          history: [],
          userMessage: body.message,
          timeoutMs: 15_000,
        });
        return Response.json({ reply: result.text, source: result.target.provider });
      } catch {
        // fall through to the local answer
      }
    }

    return Response.json({ reply: localAnswer(body.message), source: "local" });
  } catch (error) {
    const message =
      error instanceof z.ZodError
        ? "Message invalide."
        : error instanceof Error
          ? error.message
          : "Erreur inconnue.";
    return Response.json({ error: message }, { status: 400 });
  }
}
