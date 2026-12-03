"use client";

import { useEffect } from "react";

const MOBILE_QUERY = "(max-width: 767px)";

/** Cell text of a header, without the sort arrows / icons. */
const labelOf = (cell: Element) => (cell.textContent ?? "").replace(/\s+/g, " ").trim();

function annotate(table: HTMLTableElement) {
    const headerRow = table.tHead?.rows[table.tHead.rows.length - 1];
    const headers = headerRow ? Array.from(headerRow.cells) : [];
    // Only plain, read-only headers turn into cards: sortable headers (buttons) need to stay reachable, so those tables just scroll.
    const eligible =
        headers.length >= 4 &&
        !table.closest("[data-no-cards]") &&
        !headers.some((header) => header.querySelector("button, a, input, select"));
    if (!eligible) {
        if (table.hasAttribute("data-cards")) table.removeAttribute("data-cards");
        return;
    }
    if (!table.hasAttribute("data-cards")) table.setAttribute("data-cards", "");

    const bodies = [...Array.from(table.tBodies), ...(table.tFoot ? [table.tFoot] : [])];
    for (const body of bodies) {
        for (const row of Array.from(body.rows)) {
            let column = 0;
            for (const cell of Array.from(row.cells)) {
                const spansRow = cell.colSpan > 1 && cell.colSpan >= headers.length - 1;
                if (spansRow) {
                    if (!cell.hasAttribute("data-span")) cell.setAttribute("data-span", "");
                } else {
                    if (cell.hasAttribute("data-span")) cell.removeAttribute("data-span");
                    const label = headers[column] ? labelOf(headers[column]) : "";
                    if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
                }
                column += cell.colSpan;
            }
        }
    }
}

/**
 * Phones only: tags every wide, non-sortable table so the mobile stylesheet (globals.css) can show its rows as
 * stacked cards with the column name above each value. Desktop is untouched — the attributes are inert there.
 */
export function ResponsiveTables() {
    useEffect(() => {
        const media = window.matchMedia(MOBILE_QUERY);
        let frame = 0;
        const run = () => {
            frame = 0;
            document.querySelectorAll("table").forEach((table) => annotate(table));
        };
        const schedule = () => {
            if (!media.matches || frame) return;
            frame = window.requestAnimationFrame(run);
        };
        const observer = new MutationObserver(schedule);
        observer.observe(document.body, { childList: true, subtree: true });
        media.addEventListener("change", schedule);
        schedule();
        return () => {
            observer.disconnect();
            media.removeEventListener("change", schedule);
            if (frame) window.cancelAnimationFrame(frame);
        };
    }, []);

    return null;
}
