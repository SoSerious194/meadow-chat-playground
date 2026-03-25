import { NextRequest, NextResponse } from "next/server";
import { generateEmbedding } from "@/lib/embeddings";
import { createClient } from "@supabase/supabase-js";

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase service credentials are missing");
  return createClient(url, key);
}

export async function POST(request: NextRequest) {
  try {
    const { clientId, workoutBlockId, exerciseNames } = await request.json();

    console.log("🔮 Update Embedding API called:", {
      clientId,
      workoutBlockId,
      exerciseNames,
    });

    if (
      !clientId ||
      !workoutBlockId ||
      !exerciseNames ||
      !Array.isArray(exerciseNames)
    ) {
      return NextResponse.json(
        {
          error:
            "Missing required fields: clientId, workoutBlockId, or exerciseNames",
        },
        { status: 400 }
      );
    }

    let updatedCount = 0;

    // Update embedding for each exercise
    for (const exerciseName of exerciseNames) {
      // Get current exercise data from database
      const { data: exerciseSets, error: fetchError } = await getServiceSupabase()
        .from("exercise_sets")
        .select(
          `
          *,
          workout_blocks!inner(
            id,
            type,
            workout_id,
            workouts!inner(
              id,
              name
            )
          )
        `
        )
        .eq("workout_block_id", workoutBlockId)
        .eq("exercise_name", exerciseName)
        .order("set_number", { ascending: true });

      if (fetchError || !exerciseSets || exerciseSets.length === 0) {
        console.error(
          `❌ Failed to fetch exercise data for ${exerciseName}:`,
          fetchError
        );
        continue;
      }

      // Get block and workout info
      const firstSet = exerciseSets[0];
      const block = firstSet.workout_blocks;
      const workout = block.workouts;

      // Get day number from program structure
      const { data: programDay } = await getServiceSupabase()
        .from("program_personalized_days")
        .select("day")
        .eq("workout_id", workout.id)
        .single();

      const dayNumber = programDay?.day || 1;

      // Get superset info
      let supersetWith: string[] = [];
      if (block.type === "superset") {
        const { data: allExercisesInBlock } = await getServiceSupabase()
          .from("exercise_sets")
          .select("exercise_name")
          .eq("workout_block_id", workoutBlockId);

        if (allExercisesInBlock) {
          const uniqueExercises = [
            ...new Set(allExercisesInBlock.map((e) => e.exercise_name)),
          ];
          supersetWith = uniqueExercises.filter(
            (name) => name !== exerciseName
          );
        }
      }

      // Build context text
      const setsCount = exerciseSets.length;
      const reps =
        exerciseSets[0].reps || exerciseSets[0].qty_display || "unknown reps";
      const rest = exerciseSets[0].rest_seconds || 0;

      const contextText = `Day ${dayNumber}, ${workout.name}, ${
        block.type === "superset" && supersetWith.length > 0
          ? "Superset with " + supersetWith.join(" and ") + ": "
          : ""
      }${exerciseName}, ${setsCount} sets of ${reps} at ${rest}s rest`;

      console.log(`  Updating embedding for: ${contextText}`);

      // Generate new embedding
      const embedding = await generateEmbedding(contextText);

      // Update or insert embedding
      const { error: upsertError } = await getServiceSupabase()
        .from("exercise_embeddings")
        .upsert(
          {
            client_id: clientId,
            workout_block_id: workoutBlockId,
            exercise_name: exerciseName,
            workout_id: workout.id,
            day_number: dayNumber,
            context_text: contextText,
            embedding: embedding,
            metadata: {
              workout_name: workout.name,
              workout_id: workout.id,
              block_id: workoutBlockId,
              block_type: block.type,
              sets_count: setsCount,
              reps: reps,
              rest_seconds: rest,
              superset_with: supersetWith.length > 0 ? supersetWith : null,
            },
            updated_at: new Date().toISOString(),
          },
          {
            onConflict: "client_id,workout_block_id,exercise_name",
            ignoreDuplicates: false,
          }
        );

      if (upsertError) {
        console.error(
          `❌ Failed to update embedding for ${exerciseName}:`,
          upsertError
        );
      } else {
        console.log(`✅ Updated embedding for ${exerciseName}`);
        updatedCount++;
      }
    }

    return NextResponse.json({
      success: true,
      updated: updatedCount,
      total: exerciseNames.length,
    });
  } catch (error) {
    console.error("Error in update-embedding API:", error);
    return NextResponse.json(
      {
        error: "Failed to update embeddings",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
