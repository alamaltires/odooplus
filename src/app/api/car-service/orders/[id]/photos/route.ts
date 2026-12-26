import { NextResponse } from "next/server";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";
import { addJobPhoto, assertCarServiceAccess, listJobPhotos } from "@/lib/server/car-service-store";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
    try {
        const userId = await getUserIdFromRequest(request);
        await assertCarServiceAccess(userId);
        return NextResponse.json({ photos: await listJobPhotos((await context.params).id) });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the photos" }, { status: 400 });
    }
}

export async function POST(request: Request, context: RouteContext) {
    try {
        const userId = await getUserIdFromRequest(request);
        await assertCarServiceAccess(userId);
        const body = (await request.json()) as { dataUrl?: string };
        return NextResponse.json({ photo: await addJobPhoto((await context.params).id, String(body.dataUrl ?? ""), userId) });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the photo" }, { status: 400 });
    }
}
