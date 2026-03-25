/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const -- copied Meadow parity code for standalone playground */
/**
 * Exercise Embeddings Utility
 * Generates and stores vector embeddings for semantic search
 */

import OpenAI from "openai";
import { createClient } from "@supabase/supabase-js";

function getOpenAI() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is missing");
  return new OpenAI({ apiKey });
}

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase service credentials are missing");
  return createClient(url, key);
}

/**
 * Generate embedding for a text using OpenAI
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  try {
    const response = await getOpenAI().embeddings.create({
      model: "text-embedding-3-small", // 1536 dimensions, fast and cheap
      input: text,
    });

    return response.data[0].embedding;
  } catch (error) {
    console.error("Error generating embedding:", error);
    throw new Error("Failed to generate embedding");
  }
}

/**
 * Build context text for an exercise
 * This is what we'll embed and search against
 */
export function buildExerciseContext(params: {
  dayNumber: number;
  workoutName: string;
  blockType: string;
  exerciseName: string;
  sets: any[];
  supersetWith?: string[];
}): string {
  const {
    dayNumber,
    workoutName,
    blockType,
    exerciseName,
    sets,
    supersetWith,
  } = params;

  // Extract set details
  const firstSet = sets[0] || {};
  const setsCount = sets.length;
  const reps = firstSet.reps || firstSet.qty_display || "";
  const restSeconds = firstSet.rest_seconds || 0;

  // Build context string with all relevant information
  let context = `Day ${dayNumber}, ${workoutName}`;

  // Add block type context
  if (blockType === "superset" && supersetWith && supersetWith.length > 0) {
    context += `, Superset with ${supersetWith.join(" and ")}`;
  } else if (blockType === "circuit") {
    context += `, Circuit`;
  }

  // Add exercise details
  context += `: ${exerciseName}`;

  if (setsCount > 0) {
    context += `, ${setsCount} sets`;
  }

  if (reps) {
    context += ` of ${reps} reps`;
  }

  if (restSeconds > 0) {
    context += ` at ${restSeconds}s rest`;
  }

  // Add superset context again for emphasis (helps with search)
  if (blockType === "superset" && supersetWith && supersetWith.length > 0) {
    context += `, supersetted with ${supersetWith.join(", ")}`;
  }

  return context;
}

/**
 * Embed all exercises for a client's program
 */
export async function embedClientProgram(
  clientId: string,
  programAssignmentId: string,
  programData: any
) {
  console.log("🔮 Starting embedding generation for client:", clientId);

  try {
    // Check if embeddings already exist for this client and program
    const { data: existingEmbeddings, error: checkError } = await getServiceSupabase()
      .from("exercise_embeddings")
      .select("id")
      .eq("client_id", clientId)
      .eq("program_assignment_id", programAssignmentId)
      .limit(1);

    if (checkError) {
      console.error("Error checking existing embeddings:", checkError);
    }

    if (existingEmbeddings && existingEmbeddings.length > 0) {
      console.log(
        "✅ Embeddings already exist for this program, skipping generation"
      );
      return {
        success: true,
        count: 0,
        skipped: true,
        message: "Embeddings already exist",
      };
    }

    console.log("🔮 No existing embeddings found, generating new ones...");

    // Delete any old embeddings for this client (in case program changed)
    const { error: deleteError } = await getServiceSupabase()
      .from("exercise_embeddings")
      .delete()
      .eq("client_id", clientId);

    if (deleteError) {
      console.error("Error deleting old embeddings:", deleteError);
    } else {
      console.log("✅ Deleted old embeddings");
    }

    const embeddingsToInsert: any[] = [];

    // Process each day
    if (programData?.programBreakdown?.days) {
      for (const day of programData.programBreakdown.days) {
        if (day.is_rest_day || !day.workouts) continue;

        const dayNumber = day.day || day.position;

        // Process each workout
        for (const workout of day.workouts) {
          const workoutName = workout.workout_name || workout.name;
          const workoutId = workout.id;

          if (!workout.blocks) continue;

          // Process each block
          for (const block of workout.blocks) {
            const blockType = block.block_type || block.type || "standard";
            const blockId = block.id;

            if (!block.exercises) continue;

            // Get all exercise names in this block (for superset context)
            const allExercisesInBlock = block.exercises.map(
              (ex: any) => ex.exercise_name || ex.name
            );

            // Process each exercise
            for (const exercise of block.exercises) {
              const exerciseName = exercise.exercise_name || exercise.name;

              // For supersets, get other exercises
              const supersetWith =
                blockType === "superset"
                  ? allExercisesInBlock.filter(
                      (name: string) => name !== exerciseName
                    )
                  : [];

              // Build context text
              const contextText = buildExerciseContext({
                dayNumber,
                workoutName,
                blockType,
                exerciseName,
                sets: exercise.sets || [],
                supersetWith,
              });

              // Generate embedding
              console.log(`  Embedding: "${contextText}"`);
              const embedding = await generateEmbedding(contextText);

              // Prepare metadata
              const metadata = {
                day_number: dayNumber,
                workout_name: workoutName,
                workout_id: workoutId,
                block_id: blockId,
                block_type: blockType,
                exercise_name: exerciseName,
                sets_count: exercise.sets?.length || 0,
                reps:
                  exercise.sets?.[0]?.reps ||
                  exercise.sets?.[0]?.qty_display ||
                  null,
                rest_seconds: exercise.sets?.[0]?.rest_seconds || null,
                superset_with: supersetWith.length > 0 ? supersetWith : null,
              };

              embeddingsToInsert.push({
                client_id: clientId,
                program_assignment_id: programAssignmentId,
                workout_id: workoutId,
                workout_block_id: blockId,
                exercise_name: exerciseName,
                day_number: dayNumber,
                context_text: contextText,
                embedding: embedding, // Pass as array - Supabase will convert to vector type
                metadata,
              });
            }
          }
        }
      }
    }

    console.log(
      `🔮 Generated ${embeddingsToInsert.length} embeddings, inserting into database...`
    );

    // Insert all embeddings in batches (Supabase has a limit)
    const batchSize = 100;
    for (let i = 0; i < embeddingsToInsert.length; i += batchSize) {
      const batch = embeddingsToInsert.slice(i, i + batchSize);

      const { error: insertError } = await getServiceSupabase()
        .from("exercise_embeddings")
        .insert(batch);

      if (insertError) {
        console.error("Error inserting embeddings batch:", insertError);
        throw insertError;
      }

      console.log(
        `  Inserted batch ${Math.floor(i / batchSize) + 1}/${Math.ceil(
          embeddingsToInsert.length / batchSize
        )}`
      );
    }

    console.log("✅ Successfully embedded all exercises!");

    return {
      success: true,
      count: embeddingsToInsert.length,
    };
  } catch (error) {
    console.error("Error embedding client program:", error);
    throw error;
  }
}

/**
 * Search for exercises using semantic similarity
 */
export async function searchExercises(
  clientId: string,
  query: string,
  options: {
    matchThreshold?: number;
    matchCount?: number;
  } = {}
) {
  const { matchThreshold = 0.3, matchCount = 10 } = options;

  try {
    // Generate embedding for the query
    const queryEmbedding = await generateEmbedding(query);

    // Call the search function
    const { data, error } = await getServiceSupabase().rpc("search_exercises_vector", {
      p_client_id: clientId,
      p_query_embedding: queryEmbedding, // Pass as array, not JSON string
      p_match_threshold: matchThreshold,
      p_match_count: matchCount,
    });

    if (error) {
      console.error("Error searching exercises:", error);
      throw error;
    }

    return data || [];
  } catch (error) {
    console.error("Error in searchExercises:", error);
    throw error;
  }
}
