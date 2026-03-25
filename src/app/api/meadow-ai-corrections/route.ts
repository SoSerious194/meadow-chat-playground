/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const -- copied Meadow parity code for standalone playground */
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { promises as fs } from "fs";
import path from "path";

// Fallback to file storage if database tables don't exist
const CORRECTIONS_FILE = path.join(process.cwd(), "corrections.json");

export async function POST(request: NextRequest) {
  console.log("🔧 CORRECTION API CALLED");

  const supabase = await createClient();

  try {
    const {
      messageId,
      originalText,
      correctedText,
      reason,
      timestamp,
      conversationContext,
    } = await request.json();

    console.log("=== CORRECTION REQUEST ===");
    console.log("messageId:", messageId);
    console.log("originalText length:", originalText?.length || 0);
    console.log("correctedText length:", correctedText?.length || 0);
    console.log("reason:", reason);

    if (!messageId || !originalText || !correctedText) {
      return NextResponse.json(
        {
          error:
            "Missing required fields: messageId, originalText, correctedText",
        },
        { status: 400 }
      );
    }

    // Try to store in database first, fallback to file storage
    let correction: any;
    try {
      const { data, error: insertError } = await supabase
        .from("ai_corrections")
        .insert({
          message_id: messageId,
          original_text: originalText,
          corrected_text: correctedText,
          correction_reason: reason || null,
          conversation_context: conversationContext || null,
          created_at: timestamp || new Date().toISOString(),
          source: "chatty_cat",
        })
        .select()
        .single();

      if (insertError) {
        throw insertError;
      }

      correction = data;
      console.log("✅ Correction stored in database:", correction.id);
    } catch (dbError) {
      console.log("📁 Database unavailable, storing in file:", dbError);

      // Fallback to file storage
      correction = {
        id: `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        message_id: messageId,
        original_text: originalText,
        corrected_text: correctedText,
        correction_reason: reason || null,
        conversation_context: conversationContext || null,
        created_at: timestamp || new Date().toISOString(),
        source: "chatty_cat",
      };

      try {
        let corrections = [];
        try {
          const fileContent = await fs.readFile(CORRECTIONS_FILE, "utf-8");
          corrections = JSON.parse(fileContent);
        } catch {
          // File doesn't exist or is invalid, start with empty array
          corrections = [];
        }

        corrections.push(correction);
        await fs.writeFile(
          CORRECTIONS_FILE,
          JSON.stringify(corrections, null, 2)
        );
        console.log("✅ Correction stored in file:", correction.id);
      } catch (fileError) {
        console.error("Error storing correction in file:", fileError);
        return NextResponse.json(
          {
            error: "Failed to store correction",
            details: "Both database and file storage failed",
          },
          { status: 500 }
        );
      }
    }

    // Analyze the correction for patterns
    const analysisResult = await analyzeCorrection({
      originalText,
      correctedText,
      reason,
      conversationContext,
    });

    // Store the analysis for future use (add to correction object for file storage)
    if (analysisResult.insights.length > 0) {
      try {
        await supabase.from("correction_insights").insert({
          correction_id: correction.id,
          insights: analysisResult.insights,
          improvement_suggestions: analysisResult.suggestions,
          confidence_score: analysisResult.confidence,
          created_at: new Date().toISOString(),
        });
        console.log("✅ Analysis stored in database");
      } catch (analysisError) {
        console.log("📁 Storing analysis with correction in file");
        // For file storage, we'll include the analysis in the correction object
        if (correction.id.startsWith("file_")) {
          correction.analysis = analysisResult;
          // Re-save the updated correction with analysis
          try {
            const fileContent = await fs.readFile(CORRECTIONS_FILE, "utf-8");
            const corrections = JSON.parse(fileContent);
            const index = corrections.findIndex(
              (c: any) => c.id === correction.id
            );
            if (index !== -1) {
              corrections[index] = correction;
              await fs.writeFile(
                CORRECTIONS_FILE,
                JSON.stringify(corrections, null, 2)
              );
            }
          } catch (fileError) {
            console.error(
              "Error updating correction file with analysis:",
              fileError
            );
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      correctionId: correction.id,
      analysis: analysisResult,
      message: "Correction stored and analyzed successfully",
    });
  } catch (error: any) {
    console.error("Correction API Error:", error);
    return NextResponse.json(
      { error: "Failed to process correction", details: error.message },
      { status: 500 }
    );
  }
}

// Analyze the correction to extract insights for improving the AI
async function analyzeCorrection(data: {
  originalText: string;
  correctedText: string;
  reason?: string;
  conversationContext?: any[];
}) {
  const insights: string[] = [];
  const suggestions: string[] = [];
  let confidence = 0.5;

  const { originalText, correctedText, reason, conversationContext } = data;

  // Basic analysis patterns
  if (originalText.length > correctedText.length * 2) {
    insights.push("AI response was too verbose");
    suggestions.push("Encourage more concise responses");
    confidence += 0.2;
  }

  if (
    correctedText.includes("exercise") &&
    !originalText.includes("exercise")
  ) {
    insights.push("Missing exercise-specific information");
    suggestions.push("Improve exercise knowledge retrieval");
    confidence += 0.3;
  }

  if (correctedText.includes("program") && !originalText.includes("program")) {
    insights.push("Missing program context");
    suggestions.push("Better program data integration needed");
    confidence += 0.3;
  }

  if (reason) {
    const reasonLower = reason.toLowerCase();

    if (reasonLower.includes("incorrect") || reasonLower.includes("wrong")) {
      insights.push("Factual accuracy issue identified");
      suggestions.push("Review data sources and fact-checking");
      confidence += 0.4;
    }

    if (
      reasonLower.includes("misunderstood") ||
      reasonLower.includes("confused")
    ) {
      insights.push("Intent understanding problem");
      suggestions.push("Improve natural language understanding");
      confidence += 0.3;
    }

    if (reasonLower.includes("incomplete") || reasonLower.includes("missing")) {
      insights.push("Response completeness issue");
      suggestions.push("Ensure all user questions are addressed");
      confidence += 0.3;
    }
  }

  // Context analysis
  if (conversationContext && conversationContext.length > 0) {
    const lastUserMessage = conversationContext
      .filter((msg: any) => msg.type === "user")
      .slice(-1)[0];

    if (lastUserMessage?.content) {
      const userMessageLower = lastUserMessage.content.toLowerCase();

      if (
        userMessageLower.includes("how many") ||
        userMessageLower.includes("what is")
      ) {
        insights.push("Question-answering accuracy needs improvement");
        suggestions.push("Enhance fact retrieval and verification");
        confidence += 0.2;
      }

      if (
        userMessageLower.includes("add") ||
        userMessageLower.includes("modify")
      ) {
        insights.push("Action understanding needs refinement");
        suggestions.push("Improve tool usage decision making");
        confidence += 0.2;
      }
    }
  }

  // Ensure confidence doesn't exceed 1.0
  confidence = Math.min(confidence, 1.0);

  return {
    insights,
    suggestions,
    confidence,
    timestamp: new Date().toISOString(),
  };
}

// GET endpoint to retrieve corrections for analysis
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = parseInt(searchParams.get("limit") || "50");
    const offset = parseInt(searchParams.get("offset") || "0");

    let corrections: any[] = [];

    const supabase = await createClient();

    try {
      // Try database first
      const { data, error } = await supabase
        .from("ai_corrections")
        .select(
          `
          *,
          correction_insights (*)
        `
        )
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) {
        throw error;
      }

      corrections = data || [];
      console.log("📊 Fetched corrections from database:", corrections.length);
    } catch (dbError) {
      console.log("📁 Database unavailable, reading from file:", dbError);

      // Fallback to file storage
      try {
        const fileContent = await fs.readFile(CORRECTIONS_FILE, "utf-8");
        const allCorrections = JSON.parse(fileContent);

        // Apply pagination
        corrections = allCorrections
          .sort(
            (a: any, b: any) =>
              new Date(b.created_at).getTime() -
              new Date(a.created_at).getTime()
          )
          .slice(offset, offset + limit);

        console.log("📊 Fetched corrections from file:", corrections.length);
      } catch (fileError) {
        console.log("📁 No corrections file found, returning empty array");
        corrections = [];
      }
    }

    return NextResponse.json({
      corrections,
      total: corrections.length,
      offset,
      limit,
      message: `Retrieved ${corrections.length} corrections`,
    });
  } catch (error: any) {
    console.error("Error fetching corrections:", error);
    return NextResponse.json(
      { error: "Failed to fetch corrections", details: error.message },
      { status: 500 }
    );
  }
}
