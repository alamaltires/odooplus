"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Images, Loader2, Trash2, X } from "lucide-react";
import { addJobPhoto, deleteJobPhoto, listJobPhotos } from "@/lib/client-car-service";
import { MAX_PHOTOS_PER_JOB, type JobPhoto } from "@/lib/car-service-types";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";

// The image helper throws plain English messages; they are shown in the active language through this table.
const KNOWN_ERRORS: Record<string, MessageKey> = {
    "This browser cannot process photos.": "cs.p.noCanvas",
    "The photo is too large.": "cs.p.tooLarge",
};

const MAX_SIDE = 1280;
const MAX_CHARS = 650_000;

/** Shrinks a camera photo to a JPEG of at most 1280 px: a phone photo is several MB, a job card only needs a clear picture. */
export async function compressImage(file: File): Promise<string> {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot process photos.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    let quality = 0.72;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrl.length > MAX_CHARS && quality > 0.3) {
        quality -= 0.12;
        dataUrl = canvas.toDataURL("image/jpeg", quality);
    }
    if (dataUrl.length > MAX_CHARS) throw new Error("The photo is too large.");
    return dataUrl;
}

type Props =
    | { orderId: string; local?: undefined; onLocalChange?: undefined }
    // Before the job order exists the photos wait in the wizard and are uploaded right after it is saved.
    | { orderId?: undefined; local: JobPhoto[]; onLocalChange: (next: JobPhoto[]) => void };

/** Take or choose photos of the car, see them, remove them. Works on a saved job order or on a new one. */
export function PhotoManager({ orderId, local, onLocalChange }: Props) {
    const { t, formatNumber } = useI18n();
    const describe = useCallback((err: unknown, fallback: MessageKey) => (err instanceof Error ? (KNOWN_ERRORS[err.message] ? t(KNOWN_ERRORS[err.message]) : err.message) : t(fallback)), [t]);
    const [saved, setSaved] = useState<JobPhoto[] | null>(orderId ? null : []);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [viewing, setViewing] = useState<JobPhoto | null>(null);
    const cameraInput = useRef<HTMLInputElement>(null);
    const galleryInput = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!orderId) return;
        let cancelled = false;
        listJobPhotos(orderId)
            .then((data) => !cancelled && setSaved(data.photos))
            .catch((err) => !cancelled && (setSaved([]), setError(describe(err, "cs.p.loadFailed"))));
        return () => {
            cancelled = true;
        };
    }, [orderId, describe]);

    const photos = orderId ? saved ?? [] : local ?? [];

    const onFiles = useCallback(
        async (files: FileList | null) => {
            if (!files || files.length === 0) return;
            setBusy(true);
            setError(null);
            try {
                for (const file of Array.from(files)) {
                    const current = orderId ? saved ?? [] : local ?? [];
                    if (current.length >= MAX_PHOTOS_PER_JOB) throw new Error(t("cs.p.maxPerJob", { max: formatNumber(MAX_PHOTOS_PER_JOB) }));
                    const dataUrl = await compressImage(file);
                    if (orderId) {
                        const { photo } = await addJobPhoto(orderId, dataUrl);
                        setSaved((previous) => [...(previous ?? []), photo]);
                    } else {
                        onLocalChange?.([...(local ?? []), { id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, dataUrl, createdAt: new Date().toISOString() }]);
                    }
                }
            } catch (err) {
                setError(describe(err, "cs.p.addFailed"));
            } finally {
                setBusy(false);
                if (cameraInput.current) cameraInput.current.value = "";
                if (galleryInput.current) galleryInput.current.value = "";
            }
        },
        [orderId, saved, local, onLocalChange, t, formatNumber, describe]
    );

    async function remove(photo: JobPhoto) {
        setError(null);
        try {
            if (orderId) {
                await deleteJobPhoto(orderId, photo.id);
                setSaved((previous) => (previous ?? []).filter((item) => item.id !== photo.id));
            } else {
                onLocalChange?.((local ?? []).filter((item) => item.id !== photo.id));
            }
            setViewing(null);
        } catch (err) {
            setError(describe(err, "cs.p.deleteFailed"));
        }
    }

    const button = "flex h-16 flex-1 items-center justify-center gap-2 rounded-2xl text-base font-semibold disabled:opacity-60";

    return (
        <div className="space-y-3">
            <div className="flex gap-3">
                <button type="button" disabled={busy || photos.length >= MAX_PHOTOS_PER_JOB} onClick={() => cameraInput.current?.click()} className={`${button} bg-(--brand) text-white`}>
                    {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Camera className="h-5 w-5" aria-hidden="true" />} {t("cs.p.take")}
                </button>
                <button type="button" disabled={busy || photos.length >= MAX_PHOTOS_PER_JOB} onClick={() => galleryInput.current?.click()} className={`${button} border border-(--line) bg-white`}>
                    <Images className="h-5 w-5" aria-hidden="true" /> {t("cs.p.gallery")}
                </button>
            </div>
            {/* capture opens the rear camera on phones and tablets; the gallery input lets several files be chosen at once. */}
            <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={(event) => void onFiles(event.target.files)} />
            <input ref={galleryInput} type="file" accept="image/*" multiple className="hidden" onChange={(event) => void onFiles(event.target.files)} />

            {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
            {saved === null ? <p className="text-sm text-(--ink-soft)">{t("cs.p.loading")}</p> : null}

            {photos.length > 0 ? (
                <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {photos.map((photo) => (
                        <li key={photo.id}>
                            <button type="button" onClick={() => setViewing(photo)} className="block aspect-square w-full overflow-hidden rounded-xl border border-(--line) bg-(--chip)">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={photo.dataUrl} alt={t("cs.p.altPhoto")} className="h-full w-full object-cover" />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : saved !== null ? (
                <p className="text-sm text-(--ink-soft)">{t("cs.p.none")}</p>
            ) : null}
            <p className="text-xs text-(--ink-soft)">{t("cs.p.count", { count: formatNumber(photos.length), max: formatNumber(MAX_PHOTOS_PER_JOB) })}</p>

            {viewing ? (
                <div role="dialog" aria-modal="true" aria-label={t("cs.p.altPhoto")} className="fixed inset-0 z-50 flex flex-col bg-black/90 p-3" onClick={() => setViewing(null)}>
                    <div className="flex justify-between">
                        <button type="button" onClick={(event) => { event.stopPropagation(); void remove(viewing); }} className="flex h-12 items-center gap-2 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white">
                            <Trash2 className="h-4 w-4" aria-hidden="true" /> {t("cs.p.delete")}
                        </button>
                        <button type="button" aria-label={t("common.close")} onClick={() => setViewing(null)} className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/15 text-white">
                            <X className="h-6 w-6" aria-hidden="true" />
                        </button>
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={viewing.dataUrl} alt={t("cs.p.altPhoto")} className="m-auto max-h-[80vh] max-w-full rounded-lg object-contain" onClick={(event) => event.stopPropagation()} />
                </div>
            ) : null}
        </div>
    );
}
