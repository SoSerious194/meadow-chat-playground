import { NextRequest, NextResponse } from "next/server";
import { searchExercises } from "@/lib/embeddings";

/**
 * API Route: Search for exercises using semantic vector search
 * POST /api/search-exercises
 */
export async function POST(request: NextRequest) {
  try {
    const { clientId, query, matchThreshold, matchCount } =
      await request.json();

    console.log("🔍 Vector Search API called:", {
      clientId,
      query,
      matchThreshold,
      matchCount,
    });

    if (!clientId || !query) {
      return NextResponse.json(
        { error: "Missing required fields: clientId or query" },
        { status: 400 }
      );
    }

    // Perform semantic search
    const results = await searchExercises(clientId, query, {
      matchThreshold: matchThreshold || 0.3, // Lower threshold for better recall
      matchCount: matchCount || 10,
    });

    console.log(`✅ Found ${results.length} matching exercises`);

    return NextResponse.json({
      success: true,
      query,
      results,
      count: results.length,
    });
  } catch (error) {
    console.error("Error in search-exercises API:", error);
    return NextResponse.json(
      {
        error: "Failed to search exercises",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
