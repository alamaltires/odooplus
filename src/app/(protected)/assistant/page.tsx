"use client";

import { FormEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, Building2, Check, CheckCircle2, ChevronUp, ClipboardCheck, Copy, Lock, Mic, MicOff, RotateCcw, Send, Sparkles, Trash2, Volume2, VolumeX, XCircle } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
    decidePriceChangeRequest,
    fetchSpeechAudio,
    getCompanies,
    listPriceChangeRequests,
    sendAssistantMessages,
    transcribeVoice,
    type PriceChangeRequest,
} from "@/lib/client-odoo";
import type { AssistantCard, ProductCardItem, ProductLot } from "@/lib/assistant-types";
import { getSelectedCompanyIds, subscribeSelectedCompanyIds } from "@/lib/company-filter";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { fmtDate, fmtNumber } from "@/lib/i18n/format";

type ChatItem = { role: "user" | "assistant"; content: string; spoken?: string; cards?: AssistantCard[]; error?: boolean };

const MAX_RECORDING_MS = 45_000;
// WhatsApp-style gestures: slide up to lock hands-free recording, slide left to cancel.
const LOCK_DISTANCE = 70;
const CANCEL_DISTANCE = 90;
const MIN_RECORDING_MS = 600;

function pickRecordingMime(): string {
    // Chrome records WebM, Safari records MP4; the server accepts both.
    for (const mime of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]) {
        if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return "";
}

// The Web Speech API is not in the TypeScript DOM lib; only the parts used here are declared.
type SpeechResultEvent = { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
type SpeechRecognitionLike = {
    lang: string;
    interimResults: boolean;
    continuous: boolean;
    onresult: ((event: SpeechResultEvent) => void) | null;
    onerror: ((event: { error: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
};

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
    if (typeof window === "undefined") return null;
    const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

// Browsers can drop an utterance that nothing references (it gets garbage collected mid-speech), so they are kept here until they end.
const liveUtterances = new Set<SpeechSynthesisUtterance>();

/** Prefers a voice installed on the device: remote ("network") voices are the ones that stop mid-sentence or fail offline. */
function pickVoice(synth: SpeechSynthesis, arabic: boolean): SpeechSynthesisVoice | undefined {
    const matching = synth.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith(arabic ? "ar" : "en"));
    return matching.find((voice) => voice.localService && voice.default) ?? matching.find((voice) => voice.localService) ?? matching[0];
}

/** Browsers only let a page speak after the user has interacted with it; touching the speech engine inside a click or tap unlocks it. */
function primeSpeech() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const unlock = new SpeechSynthesisUtterance(" ");
    unlock.volume = 0;
    window.speechSynthesis.speak(unlock);
}

// Reading answers aloud with the browser's own speech synthesis (free; the voices depend on the device). Used when the cloud voice is not available.
function speakText(text: string, t: (key: MessageKey, params?: Record<string, string | number>) => string, onProblem?: (message: string) => void) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const clean = text.replace(/[*#`_>|]/g, " ").replace(/\s+/g, " ").trim();
    if (!clean) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const arabic = /[\u0600-\u06FF]/.test(clean);
    // Short pieces: some browsers stop long utterances after about 15 seconds.
    const parts = clean.match(/[^.!?\u061F]+[.!?\u061F]?/g)?.map((part) => part.trim()).filter(Boolean) ?? [clean];
    // Speaking right after cancel() can swallow the new speech, so give the engine a moment first.
    window.setTimeout(() => {
        synth.resume();
        const voice = pickVoice(synth, arabic);
        if (arabic && !voice) onProblem?.(t("asst.err.noArabicVoice"));
        for (const part of parts) {
            const utterance = new SpeechSynthesisUtterance(part);
            utterance.lang = arabic ? "ar-AE" : "en-US";
            if (voice) utterance.voice = voice;
            const release = () => liveUtterances.delete(utterance);
            utterance.onend = release;
            utterance.onerror = (event) => {
                release();
                // "interrupted" and "canceled" just mean something else started speaking or stopped it on purpose.
                if (event.error !== "interrupted" && event.error !== "canceled") {
                    console.warn("Browser voice error:", event.error, voice?.name);
                    onProblem?.(
                        event.error === "not-allowed"
                            ? t("asst.theBrowserBlockedThe")
                            : t("asst.voiceStopped", { error: `${event.error}${voice ? `, ${voice.name}` : ""}` })
                    );
                }
            };
            liveUtterances.add(utterance);
            synth.speak(utterance);
        }
    }, 120);
}

function stopSpeaking() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    liveUtterances.clear();
}

function money(value: number) {
    return fmtNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function LotRow({ lot, cheapest }: { lot: ProductLot; cheapest: boolean }) {
    const { t, tn } = useI18n();
    const [open, setOpen] = useState(false);
    const prices = [...lot.prices].sort((a, b) => a.price - b.price);
    const best = prices[0];
    const others = prices.slice(1);
    return (
        <li className="py-2.5 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                        {lot.year ? <span>{lot.year}</span> : null}
                        <span className={lot.year ? "text-xs font-normal text-(--ink-soft)" : ""}>{lot.lot ? `Lot ${lot.lot}` : "No lot"}</span>
                        {cheapest ? <span className="rounded-full bg-(--accent-soft) px-1.5 py-0.5 text-[10px] font-semibold text-green-900">{t("asst.lowest")}</span> : null}
                    </p>
                    <p className={`text-[11px] ${lot.stock > 0 ? "font-medium text-green-800" : "text-(--ink-soft)"}`}>
                        {lot.stock > 0 ? t("asst.inStock", { count: fmtNumber(lot.stock) }) : t("asst.outOfStock")}
                    </p>
                </div>
                {best ? (
                    <div className="shrink-0 text-end">
                        <p className="text-base font-bold tabular-nums leading-tight">{money(best.price)} <span className="text-xs font-medium text-(--ink-soft)">{best.currency}</span></p>
                        <p className="max-w-40 truncate text-[11px] text-(--ink-soft)">{best.pricelist}</p>
                    </div>
                ) : (
                    <p className="shrink-0 text-xs text-(--ink-soft)">{t("asst.noPrice")}</p>
                )}
            </div>
            {others.length > 0 ? (
                <>
                    {open ? (
                        <ul className="mt-1.5 divide-y divide-(--line) rounded-lg bg-black/3 px-3">
                            {others.map((price, index) => (
                                <li key={`${price.pricelist}|${price.currency}|${index}`} className="flex items-center justify-between gap-3 py-1.5 text-xs">
                                    <span className="min-w-0 truncate text-(--ink-soft)">{price.pricelist}</span>
                                    <span className="shrink-0 font-semibold tabular-nums">{money(price.price)} {price.currency}</span>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                    <button type="button" onClick={() => setOpen(!open)} className="mt-1 text-[11px] font-semibold text-(--brand)">
                        {open ? t("asst.hideOtherPricelists") : tn("asst.morePricelists", others.length)}
                    </button>
                </>
            ) : null}
        </li>
    );
}

function ProductCard({ item }: { item: ProductCardItem }) {
    const { t, tn } = useI18n();
    const totalStock = item.lots.reduce((sum, lot) => sum + lot.stock, 0);
    const bestOf = (lot: ProductLot) => (lot.prices.length > 0 ? Math.min(...lot.prices.map((price) => price.price)) : null);
    const lotBest = item.lots.map(bestOf);
    const known = lotBest.filter((value): value is number => value !== null);
    // Only worth flagging when the lots are really priced differently.
    const lowest = new Set(known).size > 1 ? Math.min(...known) : null;
    return (
        <div className="rounded-2xl border border-(--line) bg-white p-3.5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <p dir="auto" className="text-sm font-semibold leading-snug">{item.name}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-(--ink-soft)">
                        {item.brand ? <span className="rounded-md bg-(--chip) px-1.5 py-0.5">{item.brand}</span> : null}
                        {item.lots.length > 1 ? <span className="rounded-md bg-(--chip) px-1.5 py-0.5">{tn("asst.nLots", item.lots.length)}</span> : null}
                        <span>#{item.productId}</span>
                    </div>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${totalStock > 0 ? "bg-(--accent-soft) text-green-900" : "bg-black/10 text-(--ink-soft)"}`}>
                    {totalStock > 0 ? t("asst.inStock", { count: fmtNumber(totalStock) }) : t("asst.outOfStock")}
                </span>
            </div>
            {item.lots.length > 1 ? <p className="mt-3 text-[11px] font-medium uppercase tracking-wide text-(--ink-soft)">{t("asst.priceByLotYear")}</p> : null}
            <ul className={`${item.lots.length > 1 ? "mt-1.5" : "mt-3"} divide-y divide-(--line) rounded-xl bg-(--chip) px-3 py-2.5`}>
                {item.lots.map((lot, index) => (
                    <LotRow key={`${lot.lot}|${lot.year}|${index}`} lot={lot} cheapest={lowest !== null && lotBest[index] === lowest} />
                ))}
            </ul>
        </div>
    );
}

function ProductGroup({ group }: { group: { search: string; total: number; items: ProductCardItem[] } }) {
    const { t, tn } = useI18n();
    const [showRest, setShowRest] = useState(false);
    const sellable = (item: ProductCardItem) => item.lots.some((lot) => lot.stock > 0 || lot.prices.length > 0);
    const inStockOf = (item: ProductCardItem) => item.lots.some((lot) => lot.stock > 0);
    // What can be sold or has a price first; out-of-stock products with no price are tucked away.
    const relevant = group.items.filter(sellable).sort((a, b) => Number(inStockOf(b)) - Number(inStockOf(a)));
    const rest = group.items.filter((item) => !sellable(item));
    const inStock = group.items.filter(inStockOf).length;
    return (
        <section>
            <div className="mb-2 flex flex-wrap items-center gap-2">
                <h3 dir="auto" className="text-sm font-bold">{group.search}</h3>
                <span className="rounded-full bg-black/5 px-2 py-0.5 text-[11px] font-medium text-(--ink-soft)">{tn("asst.nProducts", group.items.length)}</span>
                {inStock > 0 ? <span className="rounded-full bg-(--accent-soft) px-2 py-0.5 text-[11px] font-medium text-green-900">{t("asst.inStock", { count: inStock })}</span> : null}
            </div>
            {group.items.length === 0 ? <p className="rounded-xl bg-black/5 px-3 py-2 text-xs">{t("asst.noProductMatched")}</p> : null}
            <div className="grid gap-2.5 sm:grid-cols-2">
                {relevant.map((item) => <ProductCard key={item.productId} item={item} />)}
            </div>
            {rest.length > 0 ? (
                <>
                    <button type="button" onClick={() => setShowRest(!showRest)} className="mt-2.5 text-xs font-semibold text-(--brand)">
                        {showRest ? t("asst.hideRest", { count: rest.length }) : t("asst.showRest", { count: rest.length })}
                    </button>
                    {showRest ? (
                        <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
                            {rest.map((item) => <ProductCard key={`${item.productId}-r`} item={item} />)}
                        </div>
                    ) : null}
                </>
            ) : null}
        </section>
    );
}

/** Plain text of the product cards, handy to paste into WhatsApp. */
function cardsToText(cards: AssistantCard[], t: (key: MessageKey, params?: Record<string, string | number>) => string): string {
    const lines: string[] = [];
    for (const card of cards) {
        if (card.type !== "products") continue;
        for (const group of card.groups) {
            lines.push(group.search);
            for (const item of group.items) {
                const usable = item.lots.filter((lot) => lot.stock > 0 || lot.prices.length > 0);
                if (usable.length === 0) continue;
                lines.push(item.name);
                for (const lot of usable) {
                    const best = [...lot.prices].sort((a, b) => a.price - b.price)[0];
                    const label = [lot.year, lot.lot ? `(${lot.lot})` : ""].filter(Boolean).join(" ") || t("asst.noLot");
                    lines.push(`  ${label}: ${best ? `${money(best.price)} ${best.currency}` : "no price"}, ${lot.stock > 0 ? `${lot.stock} in stock` : "out of stock"}`);
                }
            }
        }
    }
    return lines.join("\n");
}

function CardView({ card }: { card: AssistantCard }) {
    const { t } = useI18n();
    if (card.type === "products") {
        return <div className="mt-3 space-y-5">{card.groups.map((group, index) => <ProductGroup key={`${group.search}|${index}`} group={group} />)}</div>;
    }
    if (card.type === "stats") {
        return (
            <div className="mt-3 rounded-xl border border-(--line) bg-white p-3 shadow-sm">
                <p className="text-sm font-semibold">{card.name}</p>
                <p className="text-xs text-(--ink-soft)">{card.title} · {card.subtitle}</p>
                {card.stats.length > 0 ? (
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {card.stats.map((stat) => (
                            <div key={stat.label} className="rounded-lg bg-black/3 px-3 py-2">
                                <p className="text-[11px] text-(--ink-soft)">{stat.label}</p>
                                <p className="text-base font-semibold tabular-nums">{stat.value}</p>
                            </div>
                        ))}
                    </div>
                ) : null}
            </div>
        );
    }
    const { request } = card;
    return (
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm">
            <p className="font-medium">{t("asst.heldForApproval", { name: request.productName })}</p>
            <p className="text-xs text-(--ink-soft)">
                {t("asst.heldDetail", { from: request.currentPrice ?? "?", to: request.newPrice, currency: request.currency, pricelist: request.pricelistName ? `(${request.pricelistName})` : "" })}
            </p>
        </div>
    );
}

function Chat() {
    const { t, tn } = useI18n();
    const [items, setItems] = useState<ChatItem[]>([]);
    const [input, setInput] = useState("");
    const [busy, setBusy] = useState(false);
    const [listening, setListening] = useState(false);
    const [transcribing, setTranscribing] = useState(false);
    const [voiceNote, setVoiceNote] = useState("");
    const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
    // Answers only cover the companies ticked in the sidebar selector.
    const selectedCompanyIds = useSyncExternalStore(subscribeSelectedCompanyIds, getSelectedCompanyIds, () => []);
    const [companyNames, setCompanyNames] = useState<Map<number, string>>(new Map());
    useEffect(() => {
        let cancelled = false;
        getCompanies()
            .then((data) => {
                if (!cancelled) setCompanyNames(new Map(data.companies.map((company) => [company.id, company.name])));
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, []);
    const scopeNames = selectedCompanyIds.map((id) => companyNames.get(id)).filter((name): name is string => Boolean(name));
    const [locked, setLocked] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [seconds, setSeconds] = useState(0);
    const pressedRef = useRef(false);
    const lockedRef = useRef(false);
    const cancelledRef = useRef(false);
    const finishModeRef = useRef<"send" | "cancel">("send");
    const pressStartRef = useRef({ x: 0, y: 0 });
    const startedAtRef = useRef(0);
    const tickRef = useRef<number | null>(null);
    const sendRef = useRef<(text: string) => Promise<void>>(async () => {});
    const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const recordTimerRef = useRef<number | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    // Audio already fetched for a text, so playing the same answer again costs nothing.
    const audioCacheRef = useRef<Map<string, string>>(new Map());
    // After the cloud voice fails (for example no credit left) skip it for a while instead of failing again on every answer.
    const cloudVoiceDownUntilRef = useRef(0);
    const endRef = useRef<HTMLDivElement>(null);
    const [voiceSupported, setVoiceSupported] = useState(false);
    const [cloudRecording, setCloudRecording] = useState(false);
    const [readAloud, setReadAloud] = useState(false);
    // Only used by the browser fallback, which can recognise one language at a time.
    const [speechLang, setSpeechLang] = useState<"en-US" | "ar-AE">("en-US");
    const [speakSupported, setSpeakSupported] = useState(false);

    const stopAudio = useCallback(() => {
        audioRef.current?.pause();
        audioRef.current = null;
        stopSpeaking();
    }, []);

    useEffect(() => {
        setCloudRecording(typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia));
        setVoiceSupported(getSpeechRecognition() !== null);
        setSpeakSupported(true);
        setReadAloud(window.localStorage.getItem("assistant-read-aloud") === "1");
        setSpeechLang(window.localStorage.getItem("assistant-speech-lang") === "ar-AE" ? "ar-AE" : "en-US");
        const cache = audioCacheRef.current;
        return () => {
            stopAudio();
            // Leaving the page while recording discards the recording and frees the microphone.
            if (recorderRef.current?.state === "recording") {
                finishModeRef.current = "cancel";
                recorderRef.current.stop();
            }
            cache.forEach((url) => URL.revokeObjectURL(url));
            cache.clear();
        };
    }, [stopAudio]);
    useEffect(() => {
        endRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [items, busy]);

    /** Reads a short text with the cloud voice; falls back to the browser voice if that fails. */
    const speak = useCallback(async (text: string) => {
        const clean = text.replace(/\s+/g, " ").trim();
        if (!clean) return;
        stopAudio();
        if (Date.now() < cloudVoiceDownUntilRef.current && !audioCacheRef.current.has(clean)) {
            speakText(clean, t, setVoiceNote);
            return;
        }
        try {
            let url = audioCacheRef.current.get(clean);
            if (!url) {
                url = URL.createObjectURL(await fetchSpeechAudio(clean));
                audioCacheRef.current.set(clean, url);
            }
            const audio = new Audio(url);
            audioRef.current = audio;
            await audio.play();
            setVoiceNote("");
        } catch (error) {
            cloudVoiceDownUntilRef.current = Date.now() + 120_000;
            setVoiceNote(`${error instanceof Error ? error.message : t("asst.theCloudVoiceFailed")}${t("asst.usingBrowserVoice")}`);
            speakText(clean, t, (message) => setVoiceNote(message));
        }
    }, [stopAudio, t]);

    const send = useCallback(async (text: string) => {
        const content = text.trim();
        if (!content || busy) return;
        const next: ChatItem[] = [...items, { role: "user", content }];
        setItems(next);
        setInput("");
        setBusy(true);
        try {
            const history = next.filter((item) => !item.error).map(({ role, content: body }) => ({ role, content: body }));
            const result = await sendAssistantMessages(history);
            setItems([...next, { role: "assistant", content: result.reply, spoken: result.spoken, cards: result.cards }]);
            if (readAloud) void speak(result.spoken || result.reply);
        } catch (error) {
            setItems([...next, { role: "assistant", content: error instanceof Error ? error.message : t("asst.somethingWentWrong"), error: true }]);
        } finally {
            setBusy(false);
        }
    }, [busy, items, readAloud, speak, t]);

    async function copy(index: number, text: string) {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedIndex(index);
            window.setTimeout(() => setCopiedIndex((current) => (current === index ? null : current)), 1500);
        } catch {
            setVoiceNote(t("asst.err.copyBlocked"));
        }
    }

    function newChat() {
        stopAudio();
        setItems([]);
        setInput("");
        setVoiceNote("");
    }

    useEffect(() => {
        sendRef.current = send;
    }, [send]);

    function toggleReadAloud() {
        primeSpeech();
        const next = !readAloud;
        setReadAloud(next);
        window.localStorage.setItem("assistant-read-aloud", next ? "1" : "0");
        if (!next) stopAudio();
    }

    function toggleSpeechLang() {
        const next = speechLang === "en-US" ? "ar-AE" : "en-US";
        setSpeechLang(next);
        window.localStorage.setItem("assistant-speech-lang", next);
    }

    /** Free browser recognition, used when the cloud recording is not available. */
    function toggleBrowserMic() {
        if (listening) {
            recognitionRef.current?.stop();
            return;
        }
        const Recognition = getSpeechRecognition();
        if (!Recognition) return;
        stopAudio();
        const recognition = new Recognition();
        recognition.lang = speechLang;
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.onresult = (event) => {
            setInput(Array.from(event.results).map((result) => result[0].transcript).join(" "));
        };
        recognition.onerror = () => setListening(false);
        // The transcript stays in the box so it can be corrected before sending.
        recognition.onend = () => setListening(false);
        recognitionRef.current = recognition;
        setListening(true);
        recognition.start();
    }

    function resetRecordingUi() {
        if (recordTimerRef.current !== null) window.clearTimeout(recordTimerRef.current);
        if (tickRef.current !== null) window.clearInterval(tickRef.current);
        recordTimerRef.current = null;
        tickRef.current = null;
        lockedRef.current = false;
        cancelledRef.current = false;
        setLocked(false);
        setCancelling(false);
        setListening(false);
        setSeconds(0);
    }

    /** Starts recording. Called when the mic is pressed; the recording stops when it is released (or sent / cancelled while locked). */
    async function startRecording() {
        stopAudio();
        setVoiceNote("");
        let stream: MediaStream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
            pressedRef.current = false;
            setVoiceNote(t("asst.err.micBlocked"));
            return;
        }
        // Released before the microphone was ready (the first press waits for the permission prompt): nothing to record.
        if (!pressedRef.current && !lockedRef.current) {
            stream.getTracks().forEach((track) => track.stop());
            setVoiceNote(t("asst.micReady"));
            return;
        }
        const mime = pickRecordingMime();
        const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        const chunks: Blob[] = [];
        finishModeRef.current = "send";
        recorder.ondataavailable = (event) => {
            if (event.data.size > 0) chunks.push(event.data);
        };
        recorder.onstop = async () => {
            stream.getTracks().forEach((track) => track.stop());
            const heldFor = Date.now() - startedAtRef.current;
            const mode = finishModeRef.current;
            resetRecordingUi();
            if (mode === "cancel") return;
            const blob = new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" });
            if (heldFor < MIN_RECORDING_MS || blob.size < 2000) {
                setVoiceNote(t("asst.holdWhileSpeaking"));
                return;
            }
            setTranscribing(true);
            try {
                const text = (await transcribeVoice(blob)).trim();
                if (!text) setVoiceNote(t("asst.notCaught"));
                else await sendRef.current(text);
            } catch (error) {
                setVoiceNote(error instanceof Error ? error.message : t("asst.transcriptionFailed"));
            } finally {
                setTranscribing(false);
            }
        };
        recorderRef.current = recorder;
        startedAtRef.current = Date.now();
        recorder.start();
        setListening(true);
        setSeconds(0);
        tickRef.current = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000)), 250);
        recordTimerRef.current = window.setTimeout(() => finishRecording("send"), MAX_RECORDING_MS);
    }

    function finishRecording(mode: "send" | "cancel") {
        finishModeRef.current = mode;
        pressedRef.current = false;
        const recorder = recorderRef.current;
        if (recorder && recorder.state === "recording") recorder.stop();
        else resetRecordingUi();
    }

    function onMicPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
        if (transcribing || busy) return;
        primeSpeech();
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        pressedRef.current = true;
        lockedRef.current = false;
        cancelledRef.current = false;
        pressStartRef.current = { x: event.clientX, y: event.clientY };
        void startRecording();
    }

    function onMicPointerMove(event: React.PointerEvent<HTMLButtonElement>) {
        if (!pressedRef.current || lockedRef.current) return;
        const dx = event.clientX - pressStartRef.current.x;
        const dy = event.clientY - pressStartRef.current.y;
        if (dy < -LOCK_DISTANCE) {
            lockedRef.current = true;
            cancelledRef.current = false;
            setLocked(true);
            setCancelling(false);
            return;
        }
        const willCancel = dx < -CANCEL_DISTANCE;
        cancelledRef.current = willCancel;
        setCancelling(willCancel);
    }

    function onMicPointerUp() {
        if (!pressedRef.current) return;
        pressedRef.current = false;
        // Locked: keep recording hands-free until Send or Cancel is pressed.
        if (lockedRef.current) return;
        finishRecording(cancelledRef.current ? "cancel" : "send");
    }

    function onMicKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
        // Keyboard users: Enter or Space starts a hands-free recording, and again to send it.
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (event.repeat || transcribing || busy) return;
        if (listening) finishRecording("send");
        else {
            lockedRef.current = true;
            setLocked(true);
            void startRecording();
        }
    }

    function toggleMic() {
        if (!cloudRecording) toggleBrowserMic();
    }

    function onSubmit(event: FormEvent) {
        event.preventDefault();
        primeSpeech();
        void send(input);
    }

    const suggestions = [
        t("asst.sug1"),
        t("asst.sug2"),
        "سعر ميشلان 205/55R16",
        t("asst.sug3"),
    ];

    return (
        <div className="mt-4 flex h-[calc(100dvh-14rem)] min-h-[30rem] flex-col overflow-hidden rounded-2xl border border-(--line) bg-white shadow-sm">
            <div className="flex items-center justify-between gap-3 border-b border-(--line) px-4 py-2.5">
                <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-(--brand) text-white"><Sparkles className="h-4.5 w-4.5" /></span>
                    <div>
                        <p className="text-sm font-semibold leading-tight">{t("asst.odooplusAssistant")}</p>
                        {selectedCompanyIds.length === 0 ? (
                            <p className="flex items-center gap-1 text-[11px] font-medium text-amber-700"><Building2 className="h-3 w-3" />{t("asst.noCompanySelectedTick")}</p>
                        ) : (
                            <p className="flex items-center gap-1 text-[11px] text-(--ink-soft)" title={scopeNames.join(", ")}>
                                <Building2 className="h-3 w-3 shrink-0" />
                                <span className="truncate">{scopeNames.length > 0 ? scopeNames.join(", ") : tn("asst.nCompanies", selectedCompanyIds.length)}</span>
                            </p>
                        )}
                    </div>
                </div>
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={toggleReadAloud}
                        aria-label={readAloud ? t("asst.stopReadingRepliesAloud") : t("asst.readRepliesAloud")}
                        title={readAloud ? t("asst.repliesAreReadAloud") : t("asst.readRepliesAloud")}
                        className={`rounded-full p-2 ${readAloud ? "bg-(--brand) text-white" : "text-(--ink-soft) hover:bg-black/5"}`}
                    >
                        {readAloud ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                    </button>
                    <button
                        type="button"
                        onClick={newChat}
                        disabled={items.length === 0}
                        aria-label={t("asst.newChat")}
                        title={t("asst.newChat")}
                        className="rounded-full p-2 text-(--ink-soft) hover:bg-black/5 disabled:opacity-30"
                    >
                        <RotateCcw className="h-4 w-4" />
                    </button>
                </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto bg-(--bg)/40 px-4 py-4">
                {items.length === 0 ? (
                    <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center text-center">
                        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-(--brand-soft) text-(--brand)"><Sparkles className="h-7 w-7" /></span>
                        <h2 className="mt-3 font-display text-2xl">{t("asst.howCanIHelp")}</h2>
                        <p className="mt-1 text-sm text-(--ink-soft)">{t("asst.typeOrTapThe")}</p>
                        <div className="mt-5 flex flex-wrap justify-center gap-2">
                            {suggestions.map((text) => (
                                <button key={text} type="button" onClick={() => { primeSpeech(); void send(text); }} dir="auto" className="rounded-full border border-(--line) bg-white px-3.5 py-2 text-xs font-medium shadow-sm transition hover:border-(--brand) hover:text-(--brand)">
                                    {text}
                                </button>
                            ))}
                        </div>
                    </div>
                ) : null}
                {items.map((item, index) => {
                    const isUser = item.role === "user";
                    const copyText = [item.content, cardsToText(item.cards ?? [], t)].filter(Boolean).join("\n");
                    return (
                        <div key={index} className={`flex gap-2.5 ${isUser ? "justify-end" : "justify-start"}`}>
                            {!isUser ? (
                                <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${item.error ? "bg-red-100 text-red-700" : "bg-(--brand) text-white"}`}><Sparkles className="h-3.5 w-3.5" /></span>
                            ) : null}
                            <div className={`min-w-0 ${isUser ? "max-w-[85%]" : item.cards && item.cards.length > 0 ? "flex-1" : "max-w-[85%]"}`}>
                                <div className={`inline-block max-w-full rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${isUser ? "rounded-br-md bg-(--brand) text-white" : item.error ? "rounded-bl-md bg-red-50 text-red-700" : "rounded-bl-md border border-(--line) bg-white"}`}>
                                    <p dir="auto" className="whitespace-pre-wrap">{item.content}</p>
                                </div>
                                {item.cards?.map((card, cardIndex) => <CardView key={cardIndex} card={card} />)}
                                {!isUser && !item.error && item.content ? (
                                    <div className="mt-1.5 flex items-center gap-3 text-[11px] text-(--ink-soft)">
                                        {speakSupported ? (
                                            <button type="button" onClick={() => void speak(item.spoken || item.content)} className="flex items-center gap-1 hover:text-(--brand)" aria-label={t("asst.readThisAnswerAloud")}>
                                                <Volume2 className="h-3.5 w-3.5" />{t("asst.listen")}
                                            </button>
                                        ) : null}
                                        <button type="button" onClick={() => void copy(index, copyText)} className="flex items-center gap-1 hover:text-(--brand)" aria-label={t("asst.copyThisAnswer")}>
                                            {copiedIndex === index ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                                            {copiedIndex === index ? t("asst.copied") : t("asst.copy")}
                                        </button>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    );
                })}
                {busy ? (
                    <div className="flex items-center gap-2.5">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-(--brand) text-white"><Sparkles className="h-3.5 w-3.5" /></span>
                        <div className="flex items-center gap-1 rounded-2xl rounded-bl-md border border-(--line) bg-white px-3.5 py-3" aria-label={t("asst.workingOnIt")}>
                            {[0, 150, 300].map((delay) => <span key={delay} className="h-1.5 w-1.5 animate-bounce rounded-full bg-(--ink-soft)" style={{ animationDelay: `${delay}ms` }} />)}
                        </div>
                    </div>
                ) : null}
                <div ref={endRef} />
            </div>

            {voiceNote ? <p className="border-t border-(--line) bg-amber-50 px-4 py-2 text-xs text-amber-800">{voiceNote}</p> : null}
            <form onSubmit={onSubmit} className="border-t border-(--line) bg-white p-3">
                <div className={`flex items-center gap-1.5 rounded-2xl border px-2 py-1.5 transition ${listening ? "border-red-400 bg-red-50" : "border-(--line) bg-white focus-within:border-(--brand)"}`}>
                    {voiceSupported && !cloudRecording ? (
                        <button type="button" onClick={toggleSpeechLang} aria-label={t("asst.switchTheSpeakingLanguage")} title={speechLang === "ar-AE" ? t("asst.listenAr") : t("asst.listenEn")} className="rounded-full bg-black/5 px-2.5 py-1.5 text-xs font-semibold">
                            {speechLang === "ar-AE" ? "ع" : "EN"}
                        </button>
                    ) : null}

                    {cloudRecording && listening ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2 px-1 text-sm" aria-live="polite">
                            <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-600" aria-hidden="true" />
                            <span className="w-10 shrink-0 font-semibold tabular-nums">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
                            {locked ? (
                                <span className="truncate text-xs text-(--ink-soft)">{t("asst.recordingPressSendWhen")}</span>
                            ) : cancelling ? (
                                <span className="truncate text-xs font-semibold text-red-700">{t("asst.releaseToCancel")}</span>
                            ) : (
                                <span className="flex min-w-0 items-center gap-3 truncate text-xs text-(--ink-soft)">
                                    <span className="truncate">{t("asst.slideCancel")}</span>
                                    <span className="hidden items-center gap-0.5 sm:flex"><ChevronUp className="h-3.5 w-3.5" /><Lock className="h-3 w-3" />{t("asst.slideUpToLock")}</span>
                                </span>
                            )}
                        </div>
                    ) : (
                        <input
                            value={input}
                            onChange={(event) => setInput(event.target.value)}
                            dir="auto"
                            placeholder={transcribing ? t("asst.transcribing") : listening ? t("asst.listeningTapTheMic") : t("asst.askOrHoldThe")}
                            maxLength={1500}
                            className="min-w-0 flex-1 bg-transparent px-2 py-2 text-sm outline-none"
                        />
                    )}

                    {cloudRecording && locked ? (
                        <>
                            <button type="button" onClick={() => finishRecording("cancel")} aria-label={t("asst.cancelRecording")} className="rounded-full p-2.5 text-red-700 hover:bg-red-100">
                                <Trash2 className="h-4 w-4" />
                            </button>
                            <button type="button" onClick={() => finishRecording("send")} aria-label={t("asst.sendRecording")} className="rounded-full bg-(--brand) p-2.5 text-white">
                                <Send className="h-4 w-4" />
                            </button>
                        </>
                    ) : (
                        <>
                            {cloudRecording ? (
                                <button
                                    type="button"
                                    onPointerDown={onMicPointerDown}
                                    onPointerMove={onMicPointerMove}
                                    onPointerUp={onMicPointerUp}
                                    onPointerCancel={onMicPointerUp}
                                    onKeyDown={onMicKeyDown}
                                    onContextMenu={(event) => event.preventDefault()}
                                    disabled={transcribing}
                                    aria-label={t("asst.holdToSpeakRelease")}
                                    title={t("asst.holdToSpeakRelease")}
                                    className={`relative touch-none select-none rounded-full p-2.5 transition disabled:opacity-40 ${listening ? "scale-125 bg-red-600 text-white" : "bg-(--chip) text-(--brand) hover:bg-(--chip-hover)"}`}
                                >
                                    {listening ? <span className="absolute inset-0 animate-ping rounded-full bg-red-400/50" aria-hidden="true" /> : null}
                                    <Mic className="relative h-4 w-4" />
                                </button>
                            ) : voiceSupported ? (
                                <button type="button" onClick={toggleMic} aria-label={listening ? t("asst.stopRecording") : t("asst.speak")} className={`rounded-full p-2.5 ${listening ? "bg-red-600 text-white" : "bg-(--chip) text-(--brand)"}`}>
                                    {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                                </button>
                            ) : null}
                            <button type="submit" disabled={busy || !input.trim() || listening} className="rounded-full bg-(--brand) p-2.5 text-white transition disabled:opacity-30" aria-label={t("asst.send")}>
                                <Send className="h-4 w-4" />
                            </button>
                        </>
                    )}
                </div>
            </form>
        </div>
    );
}

type ApprovalFilter = "pending" | "approved" | "rejected" | "all";

function timeAgo(iso: string, t: (key: MessageKey, params?: Record<string, string | number>) => string): string {
    const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
    if (minutes < 1) return t("asst.justNow");
    if (minutes < 60) return t("asst.minAgo", { n: minutes });
    const hours = Math.round(minutes / 60);
    if (hours < 24) return t("asst.hAgo", { n: hours });
    const days = Math.round(hours / 24);
    return days < 30 ? t("asst.dAgo", { n: days }) : fmtDate(new Date(iso));
}

const STATUS_STYLE: Record<PriceChangeRequest["status"], { label: MessageKey; className: string }> = {
    pending: { label: "asst.status.pending", className: "bg-amber-100 text-amber-900" },
    approved: { label: "asst.status.approved", className: "bg-(--accent-soft) text-green-900" },
    rejected: { label: "asst.status.rejected", className: "bg-red-100 text-red-800" },
};

function ApprovalCard({ item, working, onDecide }: { item: PriceChangeRequest; working: boolean; onDecide: (decision: "approved" | "rejected") => void }) {
    const { t } = useI18n();
    const status = STATUS_STYLE[item.status];
    const delta = item.currentPrice && item.currentPrice > 0 ? ((item.newPrice - item.currentPrice) / item.currentPrice) * 100 : null;
    const up = delta !== null && delta > 0;
    return (
        <article className={`rounded-2xl border bg-white p-4 shadow-sm ${item.status === "pending" ? "border-amber-300" : "border-(--line)"}`}>
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h3 dir="auto" className="text-sm font-semibold leading-snug">{item.productName}</h3>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-(--ink-soft)">
                        {item.sku ? <span className="rounded-md bg-(--chip) px-1.5 py-0.5">{item.sku}</span> : null}
                        {item.pricelistName ? <span className="rounded-md bg-(--chip) px-1.5 py-0.5">{item.pricelistName}</span> : null}
                        <span>#{item.productId}</span>
                    </div>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${status.className}`}>{t(status.label)}</span>
            </div>

            <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-(--chip) px-3.5 py-3">
                <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-(--ink-soft)">{t("asst.current")}</p>
                    <p className="text-base font-semibold tabular-nums text-(--ink-soft)">{item.currentPrice !== null ? money(item.currentPrice) : "-"}</p>
                </div>
                <ArrowRight className="h-5 w-5 shrink-0 text-(--ink-soft)" aria-hidden="true" />
                <div className="text-end">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-(--ink-soft)">{t("asst.newPrice")}</p>
                    <p className="text-xl font-bold tabular-nums leading-tight">{money(item.newPrice)} <span className="text-xs font-medium text-(--ink-soft)">{item.currency}</span></p>
                    {delta !== null ? (
                        <p className={`text-xs font-semibold ${up ? "text-green-700" : "text-red-700"}`}>{up ? "+" : ""}{delta.toFixed(1)}%</p>
                    ) : null}
                </div>
            </div>

            {item.reason ? <p dir="auto" className="mt-2.5 text-sm text-(--ink-soft)">&ldquo;{item.reason}&rdquo;</p> : null}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-(--ink-soft)">
                    {item.requestedByEmail || t("asst.unknown")} &middot; {timeAgo(item.createdAt, t)}
                    {item.decidedByEmail ? <> &middot; {t("asst.decidedBy", { status: t(status.label), who: item.decidedByEmail })}</> : null}
                </p>
                {item.status === "pending" ? (
                    <div className="flex gap-2">
                        <button type="button" disabled={working} onClick={() => onDecide("rejected")} className="flex items-center gap-1.5 rounded-full border border-red-300 px-3.5 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-40">
                            <XCircle className="h-4 w-4" />{t("asst.reject")}
                        </button>
                        <button type="button" disabled={working} onClick={() => onDecide("approved")} className="flex items-center gap-1.5 rounded-full bg-green-700 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-green-800 disabled:opacity-40">
                            <CheckCircle2 className="h-4 w-4" />{t("asst.approve")}
                        </button>
                    </div>
                ) : null}
            </div>
        </article>
    );
}

function Approvals() {
    const { t } = useI18n();
    const [requests, setRequests] = useState<PriceChangeRequest[] | null>(null);
    const [error, setError] = useState("");
    const [workingId, setWorkingId] = useState("");
    const [filter, setFilter] = useState<ApprovalFilter>("pending");

    const load = useCallback(async () => {
        try {
            setRequests((await listPriceChangeRequests()).requests);
            setError("");
        } catch (loadError) {
            setError(loadError instanceof Error ? loadError.message : t("asst.failedToLoadRequests"));
        }
    }, [t]);
    useEffect(() => { void load(); }, [load]);

    async function decide(id: string, decision: "approved" | "rejected") {
        setWorkingId(id);
        try {
            await decidePriceChangeRequest(id, decision);
            await load();
        } catch (decideError) {
            setError(decideError instanceof Error ? decideError.message : t("asst.failedToSaveThe"));
        } finally {
            setWorkingId("");
        }
    }

    const counts = {
        pending: requests?.filter((item) => item.status === "pending").length ?? 0,
        approved: requests?.filter((item) => item.status === "approved").length ?? 0,
        rejected: requests?.filter((item) => item.status === "rejected").length ?? 0,
        all: requests?.length ?? 0,
    };
    const visible = (requests ?? []).filter((item) => filter === "all" || item.status === filter);
    const filters: Array<{ key: ApprovalFilter; label: string }> = [
        { key: "pending", label: t("asst.status.pending") },
        { key: "approved", label: t("asst.status.approved") },
        { key: "rejected", label: t("asst.status.rejected") },
        { key: "all", label: t("asst.filterAll") },
    ];

    return (
        <div className="mt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                    {filters.map(({ key, label }) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setFilter(key)}
                            className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${filter === key ? "border-(--brand) bg-(--brand) text-white" : "border-(--line) bg-white hover:border-(--brand)"}`}
                        >
                            {label}
                            <span className={`rounded-full px-1.5 text-[10px] ${filter === key ? "bg-white/25" : "bg-black/5"}`}>{counts[key]}</span>
                        </button>
                    ))}
                </div>
                <button type="button" onClick={() => void load()} className="flex items-center gap-1.5 text-xs font-medium text-(--ink-soft) hover:text-(--brand)">
                    <RotateCcw className="h-3.5 w-3.5" />{t("asst.refresh")}
                </button>
            </div>
            <p className="mt-2 text-xs text-(--ink-soft)">{t("asst.approvingRecordsTheDecision")}</p>
            {error ? <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

            {requests === null ? (
                <div className="mt-4 grid gap-3 sm:grid-cols-2" aria-label={t("asst.loading")}>
                    {[0, 1].map((key) => <div key={key} className="h-44 animate-pulse rounded-2xl bg-black/5" />)}
                </div>
            ) : visible.length === 0 ? (
                <div className="mt-4 flex flex-col items-center rounded-2xl border border-dashed border-(--line) bg-white px-6 py-12 text-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-(--brand-soft) text-(--brand)"><ClipboardCheck className="h-6 w-6" /></span>
                    <p className="mt-3 text-sm font-semibold">{filter === "pending" ? t("asst.nothingWaiting") : t("asst.noRequests")}</p>
                    <p className="mt-1 text-xs text-(--ink-soft)">{t("asst.priceChangesAskedFor")}</p>
                </div>
            ) : (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {visible.map((item) => (
                        <ApprovalCard key={item.id} item={item} working={workingId === item.id} onDecide={(decision) => void decide(item.id, decision)} />
                    ))}
                </div>
            )}
        </div>
    );
}

export default function AssistantPage() {
    const { t } = useI18n();
    const { role, loading } = useAuth();
    const [tab, setTab] = useState<"chat" | "approvals">("chat");

    if (loading) return null;
    if (role !== "admin") {
        return <div className="p-6 text-sm">{t("asst.theAssistantIsOnly")}</div>;
    }

    const tabClass = (active: boolean) =>
        `flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition ${active ? "border-(--brand) text-(--brand)" : "border-transparent text-(--ink-soft)"}`;

    return (
        <div className="mx-auto max-w-5xl p-4 sm:p-6">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("asst.assistant")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">{t("asst.askByTypingOr")}</p>
                </div>
                <Sparkles className="h-8 w-8 text-(--brand)" aria-hidden="true" />
            </div>
            <div className="mt-6 flex gap-2 border-b border-(--line)">
                <button onClick={() => setTab("chat")} className={tabClass(tab === "chat")}><Sparkles className="h-4 w-4" />{t("asst.chat")}</button>
                <button onClick={() => setTab("approvals")} className={tabClass(tab === "approvals")}><ClipboardCheck className="h-4 w-4" />{t("asst.approvals")}</button>
            </div>
            {tab === "chat" ? <Chat /> : <Approvals />}
        </div>
    );
}
