import { NextResponse } from "next/server";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";
import { assertCarServiceAccess, deleteJobPhoto } from "@/lib/server/car-service-store";

export async function DELETE(request: Request, context: { params: Promise<{ id: string; photoId: string }> }) {
    try {
        const userId = await getUserIdFromRequest(request);
        await assertCarServiceAccess(userId);
        const { id, photoId } = await context.params;
        await deleteJobPhoto(id, photoId);
        return NextResponse.json({ ok: true });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to delete the photo" }, { status: 400 });
    }
}
