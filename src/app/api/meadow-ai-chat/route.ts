/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const -- copied Meadow parity code for standalone playground */
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { createClient } from "@supabase/supabase-js";
import { recordAiUsage, usageFromOpenAICompletion } from "@/lib/recordAiUsage";
import {
  getClientProgramWorkoutsByProgramId,
  getClientProgramWorkoutsGroupedByDay,
  getAvailableWorkouts,
} from "@/lib/clientPrograms";

function getOpenAI() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is missing");
  return new OpenAI({ apiKey });
}

// Enhanced RPC functions for comprehensive program management
const AVAILABLE_RPCS = [
  // Program Reading Functions
  {
    name: "get_client_program_structure",
    desc: "Get complete program with all workouts, exercises, and details",
  },
  {
    name: "get_program_workouts_by_program_id",
    desc: "Get workouts from client_program_days for a given program_id",
  },
  { name: "get_day_workout", desc: "Get detailed workout for a specific day" },
  {
    name: "search_exercises_by_name",
    desc: "Find exercises with fuzzy matching",
  },
  {
    name: "get_available_workouts",
    desc: "List all available workouts for assignment",
  },
  { name: "get_program_statistics", desc: "Get program overview stats" },

  // Program Editing Functions
  {
    name: "modify_exercise_sets",
    desc: "Modify exercises (add/remove sets, change reps/rest)",
  },
  { name: "assign_workout_to_day", desc: "Assign workouts to specific days" },
  { name: "clear_program_day", desc: "Remove all workouts from a day" },
  { name: "create_workout_from_scratch", desc: "Create new workouts" },
  { name: "add_workout_block", desc: "Add blocks to workouts" },
  { name: "add_exercise_to_block", desc: "Add exercises to blocks" },

  // Legacy functions for compatibility
  { name: "add_exercise_sets", desc: "Add more sets to an existing exercise" },
  { name: "modify_workout_block_exercise", desc: "Modify exercise parameters" },
  {
    name: "create_personalized_workout_copy",
    desc: "Create a personalized copy of a template workout",
  },
  {
    name: "fn_assign_workout_to_personalized_day",
    desc: "Assign a workout to a specific day",
  },
  {
    name: "get_client_workout_structure",
    desc: "Get the complete structure of a client program",
  },
  {
    name: "get_exercise_id_by_name",
    desc: "Find exercise ID by searching exercise name",
  },
  { name: "clear_day", desc: "Remove all workouts from a specific day" },
  { name: "move_day", desc: "Move a workout from one day to another" },
  { name: "swap_days", desc: "Swap workouts between two days" },
  {
    name: "create_full_workout",
    desc: "Create a completely new workout from scratch",
  },
];

// OpenAI Function Tools for advanced program management
const FUNCTION_TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "search_exercises_vector",
      description:
        "Search for exercises in the client's program using semantic search. Use this to find exercises by name (even with typos), find all exercises for a muscle group, or understand what exercises are available. Returns full context including day, workout name, sets, reps, rest, and superset information. Each result includes an 'exercise_id' field that must be used when calling modify_exercise_sets.",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          query: {
            type: "string",
            description:
              "Natural language search query (e.g., 'calf raises', 'chest exercises', 'exercises on day 2', 'supersets')",
          },
          match_count: {
            type: "integer",
            description: "Maximum number of results to return (default: 10)",
            default: 10,
          },
        },
        required: ["client_id", "query"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_program_workouts_by_program_id",
      description:
        "Fetch workouts via client_program_days by program_id. Optionally return grouped by day.",
      parameters: {
        type: "object",
        properties: {
          program_id: {
            type: "string",
            description: "UUID of the program",
          },
          grouped: {
            type: "boolean",
            description: "If true, group results by day",
            default: false,
          },
        },
        required: ["program_id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "modify_exercise_sets",
      description:
        "Modify exercise sets (add/remove sets, change reps, change rest periods). Provide workout_id, workout_block_id, and exercise_id (UUID).",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          workout_id: {
            type: "string",
            description:
              "UUID of the workout (from search result's workout_id field)",
          },
          workout_block_id: {
            type: "string",
            description:
              "UUID of the workout block containing the exercise (from search result's workout_block_id field)",
          },
          exercise_id: {
            type: "string",
            description:
              "UUID of the exercise to modify (from search_exercises_vector result's exercise_id field)",
          },
          modification_type: {
            type: "string",
            enum: ["add_sets", "remove_sets", "change_reps", "change_rest"],
            description: "Type of modification to make",
          },
          modification_data: {
            type: "object",
            description:
              "Data for the modification (e.g., {sets_to_add: 2} or {reps: 12})",
          },
          apply_to_superset: {
            type: "boolean",
            description:
              "If true and exercise is in a superset, apply modification to ALL exercises in the superset",
            default: true,
          },
        },
        required: [
          "client_id",
          "workout_id",
          "workout_block_id",
          "exercise_id",
          "modification_type",
          "modification_data",
        ],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_exercise_alternatives",
      description:
        "Get alternative exercises (easier regression, harder progression, or similar movements based on muscle groups and patterns). Use this when client has pain, needs different difficulty, or wants equipment substitution.",
      parameters: {
        type: "object",
        properties: {
          exercise_name: {
            type: "string",
            description: "Name of the exercise to find alternatives for",
          },
          alternative_type: {
            type: "string",
            enum: ["regression", "progression", "similar", "equipment_swap"],
            description:
              "Type of alternative: regression (easier), progression (harder), similar (same muscles/pattern), equipment_swap (different equipment)",
          },
        },
        required: ["exercise_name", "alternative_type"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "replace_exercise",
      description:
        "Replace an exercise in the workout with a different one using IDs. Use this after getting alternatives from get_exercise_alternatives. Preserves sets, reps, and rest periods.",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          workout_block_id: {
            type: "string",
            description:
              "UUID of the workout block (from search_exercises_vector results)",
          },
          old_exercise_id: {
            type: "string",
            description: "UUID of the current exercise to replace",
          },
          new_exercise_id: {
            type: "string",
            description: "UUID of the new exercise to use",
          },
        },
        required: [
          "client_id",
          "workout_block_id",
          "old_exercise_id",
          "new_exercise_id",
        ],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "replace_exercise_manual",
      description:
        "Manually replace an exercise in a workout block with a different exercise from the exercise library. Use this when user wants to swap exercises, especially for regression replacements.",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          workout_block_id: {
            type: "string",
            description:
              "UUID of the workout block containing the exercise to replace",
          },
          old_exercise_name: {
            type: "string",
            description: "Name of the exercise to replace",
          },
          new_exercise_library_id: {
            type: "string",
            description: "UUID of the new exercise from exercise_library",
          },
        },
        required: [
          "client_id",
          "workout_block_id",
          "old_exercise_name",
          "new_exercise_library_id",
        ],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "assign_workout_to_day",
      description: "Assign a workout to a specific day in the client's program",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          day_number: {
            type: "integer",
            description: "Day number (1-7)",
          },
          workout_id: {
            type: "string",
            description: "UUID of the workout to assign",
          },
          replace_existing: {
            type: "boolean",
            description: "Whether to replace existing workout on this day",
            default: true,
          },
        },
        required: ["client_id", "day_number", "workout_id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_client_assessment_data",
      description:
        "Get client's personal information, goals, equipment, limitations, and assessment responses. Use this when asked about age, goals, equipment, or any personal details.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_current_program_info",
      description:
        "Get the user's current program information including program name, type (regular or personalized), goals, schedule, and assignment details. Use this when asked about program name, program details, or what program the user is currently on.",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
        },
        required: ["client_id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_client_mobility_data",
      description:
        "Get client's mobility assessment data including joint range of motion, flexibility scores, and movement quality. Use this when asked about mobility, joint pain, or range of motion.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_available_workouts",
      description: "Get list of available workouts that can be assigned",
      parameters: {
        type: "object",
        properties: {
          coach_id: {
            type: "string",
            description:
              "UUID of the coach (optional, defaults to current coach)",
          },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "create_workout_from_scratch",
      description: "Create a completely new workout",
      parameters: {
        type: "object",
        properties: {
          workout_name: {
            type: "string",
            description: "Name for the new workout",
          },
          description: {
            type: "string",
            description: "Description of the workout",
          },
          duration: {
            type: "string",
            description: "Expected duration (e.g., '45 min')",
          },
          difficulty: {
            type: "string",
            description:
              "Difficulty level (e.g., 'Beginner', 'Intermediate', 'Advanced')",
          },
        },
        required: ["workout_name"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "clear_program_day",
      description: "Remove all workouts from a specific day",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          day_number: {
            type: "integer",
            description: "Day number (1-7) to clear",
          },
        },
        required: ["client_id", "day_number"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "move_workout",
      description:
        "Preview moving/swapping workouts between dates. Shows what will happen before executing the change.",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          from_date: {
            type: "string",
            description: "Source date in format like 'Oct 7' or 'Dec 15'",
          },
          to_date: {
            type: "string",
            description: "Destination date in format like 'Oct 9' or 'Dec 17'",
          },
        },
        required: ["client_id", "from_date", "to_date"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "execute_workout_move",
      description:
        "Execute the actual workout move/swap after user confirmation. Use this after move_workout when user confirms.",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          from_date: {
            type: "string",
            description: "Source date in format like 'Oct 7' or 'Dec 15'",
          },
          to_date: {
            type: "string",
            description: "Destination date in format like 'Oct 9' or 'Dec 17'",
          },
        },
        required: ["client_id", "from_date", "to_date"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "detect_injury_risk_and_suggest_regression",
      description:
        "Detect exercises that may be causing pain based on user's reported pain region. Analyzes coach_notes risk_alerts in exercise_library and suggests regression alternatives. Use when user mentions pain, discomfort, or injury.",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          pain_region: {
            type: "string",
            description:
              "Body region where user is experiencing pain (e.g., 'low_back', 'knee', 'shoulder', 'hip')",
          },
          specific_exercise_name: {
            type: "string",
            description:
              "Optional: specific exercise name if user mentions it (e.g., 'cable pancakes'). If not provided, will scan entire program.",
          },
        },
        required: ["client_id", "pain_region"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_scheduled_workout",
      description:
        "Get the scheduled workout for a specific date from the client's calendar. Use this when user asks about workouts on specific dates like 'today', 'tomorrow', 'Monday', or specific dates. Returns workout details including name, exercises, and schedule information.",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          date: {
            type: "string",
            description:
              "Date in ISO format (YYYY-MM-DD) or relative terms. For relative dates, use the current date provided in the system prompt to calculate the target date.",
          },
        },
        required: ["client_id", "date"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "reorder_workouts",
      description:
        "Swap or reorder workouts between two dates. Use this when the user wants to swap workouts between specific dates (e.g., 'swap Monday and Wednesday', 'move Tuesday's workout to Friday'). Dates should be in ISO format (YYYY-MM-DD).",
      parameters: {
        type: "object",
        properties: {
          client_id: {
            type: "string",
            description: "UUID of the client",
          },
          date1: {
            type: "string",
            description:
              "First date in ISO format (YYYY-MM-DD) to swap with date2",
          },
          date2: {
            type: "string",
            description:
              "Second date in ISO format (YYYY-MM-DD) to swap with date1",
          },
        },
        required: ["client_id", "date1", "date2"],
      },
    },
  },
];

// Helper function to extract all exercises from client data (grouped by unique exercise)
function extractAllExercises(clientData: any) {
  const exerciseMap = new Map();

  if (!clientData?.programData?.programBreakdown) {
    console.log("❌ No program breakdown found in clientData");
    return [];
  }

  // Extract exercises from the real program breakdown data
  const breakdown = clientData.programData.programBreakdown;

  if (breakdown.days) {
    breakdown.days.forEach((day: any, dayIndex: number) => {
      if (day.workouts) {
        day.workouts.forEach((workout: any) => {
          if (workout.blocks) {
            workout.blocks.forEach((block: any) => {
              if (block.exercises) {
                block.exercises.forEach((exercise: any) => {
                  const exerciseName = exercise.exercise_name || exercise.name;
                  const workoutName = workout.workout_name || workout.name;
                  const blockName = block.block_name || block.name;

                  // Create a unique key for each exercise in each workout/day combination
                  const exerciseKey = `${exerciseName}|${workoutName}|${
                    dayIndex + 1
                  }`;

                  // Only add if we haven't seen this exercise in this workout/day before
                  if (!exerciseMap.has(exerciseKey)) {
                    // Count total sets for this exercise in this block
                    const setsForThisExercise = block.exercises.filter(
                      (ex: any) =>
                        (ex.exercise_name || ex.name) === exerciseName,
                    ).length;

                    exerciseMap.set(exerciseKey, {
                      name: exerciseName,
                      workout: workoutName,
                      day: dayIndex + 1,
                      block: blockName,
                      totalSets: setsForThisExercise,
                      reps: exercise.reps || exercise.qty_display,
                      rest: exercise.rest_seconds,
                    });
                  }
                });
              }
            });
          }
        });
      }
    });
  }

  const exercises = Array.from(exerciseMap.values());
  console.log(`✅ Extracted ${exercises.length} unique exercises`);

  return exercises;
}

// Helper function to normalize words (handle singular/plural)
function normalizeWord(word: string): string {
  // Remove common plural endings
  if (word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.endsWith("es")) return word.slice(0, -2);
  if (word.endsWith("s") && word.length > 3) return word.slice(0, -1);
  return word;
}

// Helper function to search exercises by name with improved matching
function searchExercisesByName(searchTerm: string, allExercises: any[]) {
  const searchLower = searchTerm.toLowerCase();
  const searchWords = searchLower.split(" ").filter((word) => word.length > 2); // Only words longer than 2 chars

  const matches = allExercises.filter((exercise) => {
    const exerciseName = (exercise.name || "").toLowerCase();

    // Exact match (highest priority)
    if (exerciseName.includes(searchLower)) {
      return true;
    }

    // Normalize both search and exercise for singular/plural matching
    const normalizedSearch = searchWords.map(normalizeWord);
    const exerciseWords = exerciseName.split(" ").map(normalizeWord);

    // All search words must be present (with normalization)
    if (normalizedSearch.length > 1) {
      const allWordsMatch = normalizedSearch.every((searchWord) =>
        exerciseWords.some(
          (exerciseWord: string) =>
            exerciseWord.includes(searchWord) ||
            searchWord.includes(exerciseWord),
        ),
      );
      return allWordsMatch;
    }

    // For single word searches, check normalized versions
    if (normalizedSearch.length === 1) {
      const searchWord = normalizedSearch[0];
      // Match if normalized search word is found in any normalized exercise word
      if (searchWord.length >= 4) {
        return exerciseWords.some(
          (exerciseWord: string) =>
            exerciseWord.includes(searchWord) ||
            searchWord.includes(exerciseWord),
        );
      }
    }

    return false;
  });

  // Sort by relevance - exact matches first, then by length
  return matches.sort((a, b) => {
    const aName = (a.name || "").toLowerCase();
    const bName = (b.name || "").toLowerCase();

    // Exact matches first
    if (aName.includes(searchLower) && !bName.includes(searchLower)) return -1;
    if (!aName.includes(searchLower) && bName.includes(searchLower)) return 1;

    // Then by name length (shorter names = more specific)
    return aName.length - bName.length;
  });
}

// Function to execute tool calls using real database queries
async function executeTool(
  toolName: string,
  args: any,
  clientData: any,
  supabase: any,
  authToken?: string,
) {
  console.log(`🔧 Executing tool: ${toolName}`, args);

  // Note: Using direct database queries since RPC functions require migration deployment
  switch (toolName) {
    case "get_client_program_structure":
      const allExercises = extractAllExercises(clientData);
      const programData = clientData?.programData || {};
      return {
        program_id: programData.programId || "unknown",
        program_name: programData.programDetails?.name || "Unknown Program",
        is_personalized: programData.isPersonalized || false,
        days_per_week: programData.programDetails?.days_per_week || 0,
        duration_min: programData.programDetails?.duration_min || 0,
        level: programData.programDetails?.level || "Unknown",
        goal: programData.programDetails?.goal || "Unknown",
        assigned_at: programData.assignedDate,
        start_date: programData.startDate,
        total_exercises: allExercises.length,
        days: programData.programBreakdown?.days || [],
        exercises: allExercises,
        message: `Retrieved complete program structure. Program: ${
          programData.programDetails?.name || "Unknown"
        } with ${allExercises.length} exercises`,
      };

    case "get_day_workout":
      const dayData =
        clientData?.programData?.programBreakdown?.days?.[args.day_number - 1];
      if (!dayData) {
        return {
          error: `No workout found for day ${args.day_number}`,
          message: `Day ${args.day_number} not found in program`,
        };
      }

      const dayExercises: any[] = [];
      if (dayData.workouts) {
        dayData.workouts.forEach((workout: any) => {
          if (workout.blocks) {
            workout.blocks.forEach((block: any) => {
              if (block.exercises) {
                block.exercises.forEach((exercise: any) => {
                  dayExercises.push({
                    name: exercise.exercise_name || exercise.name,
                    sets: exercise.sets,
                    reps: exercise.reps,
                    rest: exercise.rest_seconds,
                    block: block.block_name || block.name,
                  });
                });
              }
            });
          }
        });
      }

      return {
        day: args.day_number,
        is_rest_day: dayData.is_rest_day || false,
        workouts: dayData.workouts || [],
        exercises: dayExercises,
        total_exercises: dayExercises.length,
        message: dayData.is_rest_day
          ? `Day ${args.day_number} is a rest day`
          : `Retrieved workout for day ${args.day_number} with ${dayExercises.length} exercises`,
      };

    case "get_program_workouts_by_program_id":
      try {
        const { program_id, grouped } = args;
        if (!program_id) {
          return { error: "program_id is required" };
        }
        if (grouped) {
          const groupedData = await getClientProgramWorkoutsGroupedByDay(
            supabase,
            program_id,
          );
          return {
            program_id,
            grouped: true,
            days: groupedData,
            message: "Retrieved client_program_days grouped by day",
          };
        }
        const rows = await getClientProgramWorkoutsByProgramId(
          supabase,
          program_id,
        );
        return {
          program_id,
          grouped: false,
          count: rows.length,
          items: rows,
          message: `Retrieved ${rows.length} client_program_days rows with joined workouts`,
        };
      } catch (error: any) {
        console.error("Error fetching program workouts by program_id:", error);
        return { error: error?.message || "Failed to fetch program workouts" };
      }

    case "search_exercises_vector":
      try {
        // Call the vector search API
        const searchResponse = await fetch(
          `${
            process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000/"
          }api/search-exercises`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              clientId: args.client_id,
              query: args.query,
              matchCount: args.match_count || 10,
            }),
          },
        );

        if (!searchResponse.ok) {
          throw new Error(`Search failed: ${searchResponse.statusText}`);
        }

        const searchData = await searchResponse.json();

        return {
          query: args.query,
          results: searchData.results,
          count: searchData.count,
          message:
            searchData.count > 0
              ? `Found ${searchData.count} exercise(s) matching "${args.query}"`
              : `No exercises found matching "${args.query}"`,
        };
      } catch (error) {
        console.error("Error in search_exercises_vector:", error);
        return {
          query: args.query,
          results: [],
          count: 0,
          error: error instanceof Error ? error.message : "Search failed",
          message: `Failed to search for "${args.query}"`,
        };
      }

    case "__deprecated_modify_exercise_sets":
      try {
        console.log("🔧 Calling modify_exercise_sets RPC:", args);

        const { data: rpcResult, error: rpcError } = await supabase.rpc(
          "modify_exercise_sets",
          {
            p_client_id: args.client_id,
            p_workout_id: args.workout_id,
            p_workout_block_id: args.workout_block_id,
            p_exercise_id: args.exercise_id,
            p_modification_type: args.modification_type,
            p_modification_data: args.modification_data,
            p_apply_to_superset: args.apply_to_superset !== false, // default true
          },
        );

        if (rpcError) {
          console.error("❌ RPC Error:", rpcError);
          return {
            success: false,
            error: rpcError.message,
            exercise: args.exercise_name,
            modification_type: args.modification_type,
          };
        }

        console.log("✅ RPC Success:", rpcResult);

        let resultToReturn: any = rpcResult;
        let exercisesModified: string[] | undefined =
          rpcResult?.exercises_modified;

        // Name-based fallback if RPC could not find sets by exercise_id
        if (
          rpcResult &&
          rpcResult.success === false &&
          typeof rpcResult.error === "string" &&
          rpcResult.error.includes("No existing sets found")
        ) {
          console.log(
            "⚠️ RPC reported no sets by exercise_id; attempting name-based fallback...",
          );

          // 1) Resolve the exercise name from exercise_library
          const { data: libRow } = await supabase
            .from("exercise_library")
            .select("name")
            .eq("id", args.exercise_id)
            .single();
          const fallbackExerciseName = libRow?.name || null;

          if (fallbackExerciseName) {
            // 2. Build robust variants for exercise_name matching and log them
            const base = String(fallbackExerciseName || "").toLowerCase();
            const variants = new Set<string>();
            variants.add(base);
            variants.add(base.replace(/-/g, " "));
            variants.add(base.replace(/\s+/g, "-"));
            // normalize common push-up spellings
            variants.add(base.replace(/push[- ]?ups?/g, "push up"));
            if (base.endsWith("s")) variants.add(base.slice(0, -1));
            if (base.endsWith("es")) variants.add(base.slice(0, -2));
            if (base.endsWith("ies")) variants.add(base.slice(0, -3) + "y");

            const likeClauses = Array.from(variants).map(
              (v) => `exercise_name.ilike.%${v}%`,
            );
            console.log("🔎 Fallback name variants:", Array.from(variants));

            // 3. Query sets by any variant within this block
            const { data: setsByName, error: nameQueryError } = await supabase
              .from("exercise_sets")
              .select("*")
              .eq("workout_block_id", args.workout_block_id)
              .or(likeClauses.join(","));

            if (nameQueryError) {
              return {
                success: false,
                error: `Fallback query failed: ${nameQueryError.message}`,
              };
            }

            console.log(
              "🔎 Fallback matched sets:",
              (setsByName || []).map((s: any) => ({
                id: s.id,
                name: s.exercise_name,
                set: s.set_number,
              })),
            );

            if (!setsByName || setsByName.length === 0) {
              return {
                success: false,
                error: `No sets found by name '${fallbackExerciseName}' in this block`,
                hint: "Ensure the search result maps to the exact displayed name",
              };
            }

            // 3) Apply the modification locally using the fetched sets
            let updatedSets: any[] = [];

            if (args.modification_type === "add_sets") {
              const setsToAdd = args.modification_data?.sets_to_add || 1;
              const newSetNumber =
                Math.max(...setsByName.map((s: any) => s.set_number)) + 1;
              const lastSet = setsByName[setsByName.length - 1];
              const newSetsPayload = Array.from({ length: setsToAdd }).map(
                (_: any, i: number) => ({
                  workout_block_id: args.workout_block_id,
                  exercise_id: args.exercise_id,
                  exercise_name: lastSet.exercise_name,
                  exercise_order: lastSet.exercise_order,
                  set_number: newSetNumber + i,
                  set_type: lastSet.set_type,
                  reps: lastSet.reps,
                  qty: lastSet.qty,
                  qty_min: lastSet.qty_min,
                  qty_max: lastSet.qty_max,
                  qty_display: lastSet.qty_display,
                  units: lastSet.units,
                  rest_seconds: lastSet.rest_seconds,
                  notes: lastSet.notes,
                }),
              );
              const { error: insertErr } = await supabase
                .from("exercise_sets")
                .insert(newSetsPayload);
              if (!insertErr) {
                resultToReturn = {
                  success: true,
                  modification_type: args.modification_type,
                  exercise_id: args.exercise_id,
                  workout_id: args.workout_id,
                  workout_block_id: args.workout_block_id,
                  sets_modified: newSetsPayload.length,
                  fallback_used: true,
                  exercises_modified: [fallbackExerciseName],
                };
                exercisesModified = [fallbackExerciseName];
              }
            } else if (args.modification_type === "change_reps") {
              const newReps = args.modification_data?.reps;
              if (newReps) {
                for (const set of setsByName) {
                  await supabase
                    .from("exercise_sets")
                    .update({
                      reps: newReps,
                      qty: newReps,
                      qty_display: `${newReps} reps`,
                      exercise_id: args.exercise_id,
                    })
                    .eq("id", set.id);
                }
                resultToReturn = {
                  success: true,
                  modification_type: args.modification_type,
                  exercise_id: args.exercise_id,
                  workout_id: args.workout_id,
                  workout_block_id: args.workout_block_id,
                  sets_modified: setsByName.length,
                  fallback_used: true,
                  exercises_modified: [fallbackExerciseName],
                };
                exercisesModified = [fallbackExerciseName];
              }
            } else if (args.modification_type === "change_rest") {
              const newRest = args.modification_data?.rest_seconds;
              if (newRest !== undefined && newRest !== null) {
                for (const set of setsByName) {
                  await supabase
                    .from("exercise_sets")
                    .update({
                      rest_seconds: newRest,
                      exercise_id: args.exercise_id,
                    })
                    .eq("id", set.id);
                }
                resultToReturn = {
                  success: true,
                  modification_type: args.modification_type,
                  exercise_id: args.exercise_id,
                  workout_id: args.workout_id,
                  workout_block_id: args.workout_block_id,
                  sets_modified: setsByName.length,
                  fallback_used: true,
                  exercises_modified: [fallbackExerciseName],
                };
                exercisesModified = [fallbackExerciseName];
              }
            } else if (args.modification_type === "remove_sets") {
              const setsToRemove = args.modification_data?.sets_to_remove || 1;
              const setsToDelete = setsByName.slice(-setsToRemove);
              for (const set of setsToDelete) {
                await supabase.from("exercise_sets").delete().eq("id", set.id);
              }
              resultToReturn = {
                success: true,
                modification_type: args.modification_type,
                exercise_id: args.exercise_id,
                workout_id: args.workout_id,
                workout_block_id: args.workout_block_id,
                sets_modified: setsToDelete.length,
                fallback_used: true,
                exercises_modified: [fallbackExerciseName],
              };
              exercisesModified = [fallbackExerciseName];
            }
          }
        }

        // Refresh embeddings for modified exercises
        try {
          const exerciseNamesForEmbeddings = exercisesModified || [];
          console.log("🔮 Refreshing embeddings after modification...");
          console.log("🔮 Embedding refresh params:", {
            clientId: args.client_id,
            workoutBlockId: args.workout_block_id,
            exerciseNames: exerciseNamesForEmbeddings,
          });

          if (exerciseNamesForEmbeddings.length > 0) {
            const embeddingResponse = await fetch(
              `${
                process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000/"
              }api/update-embedding`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  clientId: args.client_id,
                  workoutBlockId: args.workout_block_id,
                  exerciseNames: exerciseNamesForEmbeddings,
                }),
              },
            );

            if (embeddingResponse.ok) {
              const embResult = await embeddingResponse.json();
              console.log("✅ Embeddings refreshed:", embResult);
            } else {
              const errorText = await embeddingResponse.text();
              console.error("⚠️ Failed to refresh embeddings:", errorText);
            }
          } else {
            console.log(
              "ℹ️ Skipping embedding refresh: no exercise names provided",
            );
          }
        } catch (embError) {
          console.error("⚠️ Embedding refresh error:", embError);
        }

        return resultToReturn;
      } catch (error) {
        console.error("❌ Error in modify_exercise_sets:", error);
        return {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
          exercise_id: args.exercise_id,
        };
      }

    case "get_exercise_alternatives":
      try {
        const { exercise_name, alternative_type } = args;
        console.log(`🔍 Finding ${alternative_type} for: ${exercise_name}`);

        // Step 1: Find the exercise in exercise_library
        const { data: exercise, error: exerciseError } = await supabase
          .from("exercise_library")
          .select(
            "id, name, regression_id, progression_id, primary_muscles, movement_patterns, equipment, difficulty",
          )
          .ilike("name", `%${exercise_name}%`)
          .limit(1)
          .single();

        if (exerciseError || !exercise) {
          console.log(`❌ Exercise "${exercise_name}" not found in library`);
          return {
            success: false,
            error: "Exercise not found in exercise library",
            exercise_name,
            suggestion: "This exercise may not have alternatives defined yet",
          };
        }

        let alternatives = [];

        // Step 2: Get alternatives based on type
        if (alternative_type === "regression" && exercise.regression_id) {
          const { data } = await supabase
            .from("exercise_library")
            .select("id, name, equipment, difficulty, primary_muscles")
            .eq("id", exercise.regression_id)
            .single();
          if (data) alternatives.push({ ...data, type: "regression (easier)" });
        }

        if (alternative_type === "progression" && exercise.progression_id) {
          const { data } = await supabase
            .from("exercise_library")
            .select("id, name, equipment, difficulty, primary_muscles")
            .eq("id", exercise.progression_id)
            .single();
          if (data)
            alternatives.push({ ...data, type: "progression (harder)" });
        }

        if (alternative_type === "similar") {
          const { data } = await supabase
            .from("exercise_library")
            .select(
              "id, name, equipment, difficulty, primary_muscles, movement_patterns",
            )
            .overlaps("movement_patterns", exercise.movement_patterns || [])
            .neq("id", exercise.id)
            .limit(5);
          if (data)
            alternatives = data.map((ex: any) => ({
              ...ex,
              type: "similar movement",
            }));
        }

        if (alternative_type === "equipment_swap") {
          const { data } = await supabase
            .from("exercise_library")
            .select("id, name, equipment, difficulty, primary_muscles")
            .overlaps("movement_patterns", exercise.movement_patterns || [])
            .neq("equipment", exercise.equipment)
            .neq("id", exercise.id)
            .limit(5);
          if (data)
            alternatives = data.map((ex: any) => ({
              ...ex,
              type: "equipment alternative",
            }));
        }

        console.log(`✅ Found ${alternatives.length} alternative(s)`);

        return {
          success: true,
          original_exercise: exercise.name,
          original_difficulty: exercise.difficulty,
          original_equipment: exercise.equipment,
          alternative_type,
          alternatives,
          count: alternatives.length,
        };
      } catch (error) {
        console.error("❌ Error in get_exercise_alternatives:", error);
        return {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
          exercise_name: args.exercise_name,
        };
      }

    case "replace_exercise":
      try {
        const {
          client_id,
          workout_block_id,
          old_exercise_id,
          new_exercise_id,
        } = args;
        console.log("🔄 Replacing exercise:", {
          old_exercise_id,
          new_exercise_id,
          workout_block_id,
        });

        // Call the replace_exercise RPC (server-side ensures workout_blocks + sets update)
        const { data: replaceResult, error: replaceError } = await supabase.rpc(
          "replace_exercise",
          {
            p_client_id: client_id,
            p_workout_block_id: workout_block_id,
            p_old_exercise_id: old_exercise_id,
            p_new_exercise_id: new_exercise_id,
          },
        );

        if (replaceError) {
          console.error("❌ RPC Error:", replaceError);
          return {
            success: false,
            error: replaceError.message,
            old_exercise_id,
          };
        }

        console.log("✅ Replace Success:", replaceResult);

        // Safety verification: ensure sets in this block now reference the new exercise and have correct names
        try {
          // Fetch the new exercise name for consistency
          const { data: newLibRow } = await supabase
            .from("exercise_library")
            .select("name")
            .eq("id", new_exercise_id)
            .single();

          const newExerciseName = newLibRow?.name || null;

          // Verify that sets are present for the new exercise in this block
          const { data: updatedSets, error: verifyErr } = await supabase
            .from("exercise_sets")
            .select("id, exercise_name")
            .eq("workout_block_id", workout_block_id)
            .eq("exercise_id", new_exercise_id);

          if (verifyErr) {
            console.warn(
              "⚠️ Verification failed after replace_exercise:",
              verifyErr,
            );
          }

          // If none found (edge case), fall back to updating sets that still reference the old exercise id
          if (!updatedSets || updatedSets.length === 0) {
            console.log(
              "⚠️ No sets found for new exercise after RPC; applying fallback update by ID",
            );
            const { error: fallbackErr } = await supabase
              .from("exercise_sets")
              .update({
                exercise_id: new_exercise_id,
                ...(newExerciseName ? { exercise_name: newExerciseName } : {}),
              })
              .eq("workout_block_id", workout_block_id)
              .eq("exercise_id", old_exercise_id);

            if (fallbackErr) {
              console.warn("⚠️ Fallback update by ID failed:", fallbackErr);
            }
          } else if (newExerciseName) {
            // Ensure all updated sets have the correct exercise_name
            const setsWithWrongName = updatedSets.filter(
              (s: any) => s.exercise_name !== newExerciseName,
            );
            if (setsWithWrongName.length > 0) {
              const { error: nameFixErr } = await supabase
                .from("exercise_sets")
                .update({ exercise_name: newExerciseName })
                .eq("workout_block_id", workout_block_id)
                .eq("exercise_id", new_exercise_id)
                .neq("exercise_name", newExerciseName);
              if (nameFixErr) {
                console.warn(
                  "⚠️ Failed to normalize exercise_name:",
                  nameFixErr,
                );
              }
            }
          }
        } catch (postCheckErr) {
          console.warn("⚠️ Post-replace verification error:", postCheckErr);
        }

        // Refresh embeddings for the replaced exercise
        try {
          console.log("🔮 Refreshing embeddings after replacement...");
          const embeddingResponse = await fetch(
            `${
              process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000/"
            }api/update-embedding`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                clientId: client_id,
                workoutBlockId: workout_block_id,
                exerciseNames: [
                  (replaceResult && (replaceResult as any).new_exercise) || "",
                ].filter(Boolean),
              }),
            },
          );

          if (embeddingResponse.ok) {
            const embResult = await embeddingResponse.json();
            console.log("✅ Embeddings refreshed:", embResult);
          } else {
            const errorText = await embeddingResponse.text();
            console.error("⚠️ Failed to refresh embeddings:", errorText);
          }
        } catch (embError) {
          console.error("⚠️ Embedding refresh error:", embError);
        }

        return replaceResult;
      } catch (error) {
        console.error("❌ Error in replace_exercise:", error);
        return {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
          old_exercise_id: args.old_exercise_id,
        };
      }

    case "assign_workout_to_day":
      return {
        day: args.day_number,
        workout_id: args.workout_id,
        message: `Assigned workout to day ${args.day_number}`,
        simulated: true,
      };

    case "search_exercises_by_name":
      const allExercisesForSearch = extractAllExercises(clientData);
      const matches = searchExercisesByName(
        args.search_term,
        allExercisesForSearch,
      );

      console.log(`🔍 Search results for "${args.search_term}":`, {
        totalExercises: allExercisesForSearch.length,
        matchesFound: matches.length,
        matches: matches.map((m) => m.name),
      });

      return {
        search_term: args.search_term,
        total_exercises_in_program: allExercisesForSearch.length,
        matches: matches.map((exercise) => ({
          exercise_name: exercise.name,
          workout_name: exercise.workout,
          day: exercise.day,
          block: exercise.block,
          total_sets: exercise.totalSets,
          reps: exercise.reps,
          rest: exercise.rest,
          similarity: exercise.name
            .toLowerCase()
            .includes(args.search_term.toLowerCase())
            ? 1.0
            : 0.8,
        })),
        message:
          matches.length > 0
            ? `Found ${matches.length} exercise(s) matching "${args.search_term}" in your program`
            : `No exercises found matching "${args.search_term}" in your current program`,
      };

    case "get_available_workouts":
      try {
        const workouts = await getAvailableWorkouts(supabase, args.coach_id);
        return {
          workouts,
          count: workouts.length,
          message: `Retrieved ${workouts.length} available workout(s)`,
        };
      } catch (error: any) {
        console.error("Error fetching available workouts:", error);
        return { error: error?.message || "Failed to fetch workouts" };
      }

    case "create_workout_from_scratch":
      return {
        workout_id: "new-workout-" + Date.now(),
        workout_name: args.workout_name,
        message: `Created new workout: ${args.workout_name}`,
        simulated: true,
      };

    case "clear_program_day":
      return {
        day: args.day_number,
        message: `Cleared all workouts from day ${args.day_number}`,
        simulated: true,
      };

    case "get_client_assessment_data":
      if (!clientData?.assessmentData) {
        return {
          hasAssessment: false,
          message: "No assessment data available for this client",
        };
      }

      return {
        hasAssessment: true,
        assessmentData: clientData.assessmentData,
        message: "Retrieved client assessment data",
      };

    case "get_current_program_info":
      try {
        const clientId = args.client_id;
        console.log(`📋 Getting current program info for client ${clientId}`);

        // Get program assignment
        const { data: programAssignments, error: programError } = await supabase
          .from("program_assignments")
          .select(
            `
            id,
            client_id,
            program_id,
            assigned_at,
            start_date,
            repeat,
            personalized_program_id
          `,
          )
          .eq("client_id", clientId)
          .order("assigned_at", { ascending: false })
          .limit(1);

        if (programError) {
          console.error("Error fetching program assignment:", programError);
          return { error: "Failed to fetch program assignment" };
        }

        if (!programAssignments || programAssignments.length === 0) {
          return {
            error: "No program assigned",
            message:
              "You don't have any assigned programs. Please complete the onboarding flow or ask your coach to assign a program.",
          };
        }

        const assignment = programAssignments[0];
        const isPersonalized = !!assignment.personalized_program_id;
        const programId =
          assignment.program_id || assignment.personalized_program_id;

        if (!programId) {
          return {
            error: "Program ID not found",
            message:
              "Your program assignment exists but the program ID is missing. Please contact your coach.",
          };
        }

        // Fetch program details from the appropriate table
        let programDetails: any = null;
        if (isPersonalized) {
          const { data: personalizedProgram, error: personalizedError } =
            await supabase
              .from("programs_personalized")
              .select(
                "id, name, image, level, goal, days_per_week, duration_min, equipment, style, session_type",
              )
              .eq("id", programId)
              .single();

          if (personalizedError) {
            console.error(
              "Error fetching personalized program:",
              personalizedError,
            );
            return {
              error: "Failed to fetch personalized program details",
              message:
                "Could not retrieve your personalized program details. Please contact your coach.",
            };
          }
          programDetails = personalizedProgram;
        } else {
          const { data: regularProgram, error: regularError } = await supabase
            .from("programs")
            .select(
              "id, name, image, level, goal, days_per_week, duration_min, equipment, style, session_type",
            )
            .eq("id", programId)
            .single();

          if (regularError) {
            console.error("Error fetching regular program:", regularError);
            return {
              error: "Failed to fetch program details",
              message:
                "Could not retrieve your program details. Please contact your coach.",
            };
          }
          programDetails = regularProgram;
        }

        if (!programDetails) {
          return {
            error: "Program details not found",
            message:
              "Your program assignment exists but the program details are missing. Please contact your coach.",
          };
        }

        return {
          success: true,
          program_name: programDetails.name,
          is_personalized: isPersonalized,
          program_type: isPersonalized
            ? "Personalized Program"
            : "Regular Program",
          assigned_date: assignment.assigned_at,
          start_date: assignment.start_date,
          repeat: assignment.repeat,
          level: programDetails.level,
          goal: programDetails.goal,
          days_per_week: programDetails.days_per_week,
          duration_min: programDetails.duration_min,
          equipment: programDetails.equipment,
          style: programDetails.style,
          session_type: programDetails.session_type,
          program_id:
            assignment.program_id || assignment.personalized_program_id,
          assignment_id: assignment.id,
        };
      } catch (error) {
        console.error("Error getting current program info:", error);
        return { error: "Failed to get program information" };
      }

    case "get_client_mobility_data":
      if (!clientData?.mobilityData || clientData.mobilityData.length === 0) {
        return {
          hasMobilityData: false,
          message: "No mobility assessment data available for this client",
        };
      }

      return {
        hasMobilityData: true,
        mobilityData: clientData.mobilityData,
        message: "Retrieved client mobility assessment data",
      };

    case "move_workout":
      try {
        const { client_id, from_date, to_date } = args;
        console.log(`📅 Previewing workout move: ${from_date} -> ${to_date}`);

        // Inline preview logic using Supabase
        const currentYear = new Date().getFullYear();
        const monthMap: Record<string, string> = {
          jan: "01",
          feb: "02",
          mar: "03",
          apr: "04",
          may: "05",
          jun: "06",
          jul: "07",
          aug: "08",
          sep: "09",
          oct: "10",
          nov: "11",
          dec: "12",
        };

        const formatDate = (dateStr: string): string => {
          const parts = dateStr.toLowerCase().trim().split(" ");
          if (parts.length !== 2) {
            throw new Error(
              `Invalid date format: ${dateStr}. Use format like "Oct 7"`,
            );
          }
          const month = monthMap[parts[0] as keyof typeof monthMap];
          if (!month) throw new Error(`Invalid month: ${parts[0]}`);
          const day = parts[1].padStart(2, "0");
          return `${currentYear}-${month}-${day}`;
        };

        const fromDateISO = formatDate(from_date);
        const toDateISO = formatDate(to_date);

        const { data: fromRows, error: fromErr } = await supabase
          .from("client_schedule")
          .select(
            `
            *,
            workouts (
              id,
              name,
              description,
              difficulty
            )
          `,
          )
          .eq("client_id", client_id)
          .eq("date", fromDateISO);

        const { data: toRows, error: toErr } = await supabase
          .from("client_schedule")
          .select(
            `
            *,
            workouts (
              id,
              name,
              description,
              difficulty
            )
          `,
          )
          .eq("client_id", client_id)
          .eq("date", toDateISO);

        if (fromErr) return { error: "Failed to fetch source date" };
        if (toErr) return { error: "Failed to fetch destination date" };

        const fromWorkout = fromRows?.[0] || null;
        const toWorkout = toRows?.[0] || null;

        if (!fromWorkout) {
          return {
            error: `No workout found on ${from_date}`,
            message: `There is no workout scheduled on ${from_date} to move.`,
          };
        }

        return {
          success: true,
          from_date: from_date,
          to_date: to_date,
          from_workout: fromWorkout
            ? {
                ...fromWorkout,
                workout_name: fromWorkout.workouts?.name || "Unknown Workout",
              }
            : null,
          to_workout: toWorkout
            ? {
                ...toWorkout,
                workout_name: toWorkout.workouts?.name || "Unknown Workout",
              }
            : null,
          action: toWorkout ? "swap" : "move",
          message: toWorkout
            ? `Ready to swap workouts: ${from_date} ↔ ${to_date}`
            : `Ready to move workout from ${from_date} to ${to_date}`,
          confirmation_required: true,
        };
      } catch (error) {
        console.error("❌ Error in move_workout:", error);
        return {
          error: "Failed to preview workout move",
          details: error instanceof Error ? error.message : "Unknown error",
        };
      }

    case "execute_workout_move":
      try {
        const { client_id, from_date, to_date } = args;
        console.log(`🔄 Executing workout move: ${from_date} -> ${to_date}`);

        // Inline execute logic using Supabase
        const currentYear = new Date().getFullYear();
        const monthMap: Record<string, string> = {
          jan: "01",
          feb: "02",
          mar: "03",
          apr: "04",
          may: "05",
          jun: "06",
          jul: "07",
          aug: "08",
          sep: "09",
          oct: "10",
          nov: "11",
          dec: "12",
        };

        const formatDate = (dateStr: string): string => {
          const parts = dateStr.toLowerCase().trim().split(" ");
          if (parts.length !== 2) {
            throw new Error(
              `Invalid date format: ${dateStr}. Use format like "Oct 7"`,
            );
          }
          const month = monthMap[parts[0] as keyof typeof monthMap];
          if (!month) throw new Error(`Invalid month: ${parts[0]}`);
          const day = parts[1].padStart(2, "0");
          return `${currentYear}-${month}-${day}`;
        };

        const fromDateISO = formatDate(from_date);
        const toDateISO = formatDate(to_date);

        const { data: fromRows } = await supabase
          .from("client_schedule")
          .select(
            `
            *,
            workouts (
              id,
              name,
              description,
              difficulty
            )
          `,
          )
          .eq("client_id", client_id)
          .eq("date", fromDateISO);
        const { data: toRows } = await supabase
          .from("client_schedule")
          .select(
            `
            *,
            workouts (
              id,
              name,
              description,
              difficulty
            )
          `,
          )
          .eq("client_id", client_id)
          .eq("date", toDateISO);

        const fromWorkout = fromRows?.[0] || null;
        const toWorkout = toRows?.[0] || null;

        if (!fromWorkout) {
          return { error: `No workout found on ${from_date} to move` };
        }

        if (toWorkout) {
          // Swap
          const { error: err1 } = await supabase
            .from("client_schedule")
            .update({ date: toDateISO })
            .eq("id", fromWorkout.id);
          const { error: err2 } = await supabase
            .from("client_schedule")
            .update({ date: fromDateISO })
            .eq("id", toWorkout.id);
          if (err1 || err2) return { error: "Failed to swap workouts" };

          return {
            success: true,
            action: "swapped",
            from_date: from_date,
            to_date: to_date,
            from_workout_name: toWorkout.workouts?.name || "Unknown Workout",
            to_workout_name: fromWorkout.workouts?.name || "Unknown Workout",
            message: `✅ Successfully swapped workouts: ${from_date} ↔ ${to_date}`,
          };
        }

        // Move only
        const { error: err } = await supabase
          .from("client_schedule")
          .update({ date: toDateISO })
          .eq("id", fromWorkout.id);
        if (err) return { error: "Failed to move workout" };

        return {
          success: true,
          action: "moved",
          from_date: from_date,
          to_date: to_date,
          workout_name: fromWorkout.workouts?.name || "Unknown Workout",
          message: `✅ Successfully moved workout from ${from_date} to ${to_date}`,
        };
      } catch (error) {
        console.error("❌ Error in execute_workout_move:", error);
        return {
          error: "Failed to execute workout move",
          details: error instanceof Error ? error.message : "Unknown error",
        };
      }

    case "get_scheduled_workout":
      try {
        const { client_id, date } = args;
        console.log(`📅 Getting scheduled workout for ${date}`);

        // Parse the date to ISO format if needed
        let targetDate = date;
        if (!date.match(/^\d{4}-\d{2}-\d{2}$/)) {
          // If not in YYYY-MM-DD format, try to parse it
          const parsedDate = new Date(date);
          if (!isNaN(parsedDate.getTime())) {
            targetDate = parsedDate.toISOString().split("T")[0];
          } else {
            return {
              error: "Invalid date format",
              message:
                "Please provide date in YYYY-MM-DD format or a valid date string",
            };
          }
        }

        console.log(`📅 Querying client_schedule for date: ${targetDate}`);

        // Query client_schedule table
        // Use gte and lt to handle any timezone issues, or use exact date match
        const { data: scheduleRows, error: scheduleError } = await supabase
          .from("client_schedule")
          .select(
            `
            *,
            workouts (
              id,
              name,
              description,
              difficulty,
              duration,
              equipment
            )
          `,
          )
          .eq("client_id", client_id)
          .eq("date", targetDate);

        console.log(`📅 Query result:`, {
          rowsFound: scheduleRows?.length || 0,
          error: scheduleError?.message,
          firstRow: scheduleRows?.[0]
            ? {
                id: scheduleRows[0].id,
                workout_id: scheduleRows[0].workout_id,
                is_rest_day: scheduleRows[0].is_rest_day,
                date: scheduleRows[0].date,
                workout_joined: !!scheduleRows[0].workouts,
              }
            : null,
        });

        if (scheduleError) {
          console.error("❌ Error querying client_schedule:", scheduleError);
          return {
            error: "Failed to fetch scheduled workout",
            details: scheduleError.message,
          };
        }

        if (!scheduleRows || scheduleRows.length === 0) {
          console.log(`❌ No schedule rows found for date ${targetDate}`);
          return {
            success: true,
            has_workout: false,
            date: targetDate,
            message: `No workout scheduled for ${targetDate}. This might be a rest day.`,
          };
        }

        const schedule = scheduleRows[0];
        const workout = schedule.workouts;

        console.log(`📅 Schedule row found:`, {
          schedule_id: schedule.id,
          workout_id: schedule.workout_id,
          is_rest_day: schedule.is_rest_day,
          workout_joined: !!workout,
          workout_name: workout?.name,
        });

        // If there's a workout, get its details including exercises
        if (schedule.workout_id) {
          // Check if workout join failed (RLS issue)
          if (!workout) {
            console.error(
              `⚠️ Workout ID exists (${schedule.workout_id}) but join returned null - possible RLS issue`,
            );
            // Try to fetch workout directly
            const { data: directWorkout, error: directError } = await supabase
              .from("workouts")
              .select("id, name, description, difficulty, duration, equipment")
              .eq("id", schedule.workout_id)
              .single();

            if (directError || !directWorkout) {
              console.error(
                `❌ Failed to fetch workout directly:`,
                directError,
              );
              return {
                success: true,
                has_workout: false,
                date: targetDate,
                message: `Schedule entry exists for ${targetDate} but workout data could not be retrieved.`,
              };
            }

            // Use directly fetched workout
            const workoutToUse = directWorkout;

            // Get workout blocks and exercises
            const { data: blocks, error: blocksError } = await supabase
              .from("workout_blocks")
              .select(
                `
                id,
                name,
                block_type,
                exercise_sets (
                  id,
                  exercise_id,
                  exercise_name,
                  exercise_order,
                  set_number,
                  set_type,
                  reps,
                  qty_display,
                  rest_seconds,
                  notes
                )
              `,
              )
              .eq("workout_id", schedule.workout_id)
              .order("block_order");

            if (blocksError) {
              console.error("❌ Error fetching workout blocks:", blocksError);
            }

            return {
              success: true,
              has_workout: true,
              date: targetDate,
              schedule_id: schedule.id,
              workout_id: schedule.workout_id,
              workout_name: workoutToUse.name,
              workout_description: workoutToUse.description,
              difficulty: workoutToUse.difficulty,
              duration: workoutToUse.duration,
              equipment: workoutToUse.equipment,
              is_completed: schedule.is_completed || false,
              completed_at: schedule.completed_at,
              blocks: blocks || [],
              message: `Found workout: ${workoutToUse.name} scheduled for ${targetDate}`,
            };
          }

          // Workout join succeeded, use it
          const workoutToUse = workout;

          // Get workout blocks and exercises
          const { data: blocks, error: blocksError } = await supabase
            .from("workout_blocks")
            .select(
              `
              id,
              name,
              block_type,
              exercise_sets (
                id,
                exercise_id,
                exercise_name,
                exercise_order,
                set_number,
                set_type,
                reps,
                qty_display,
                rest_seconds,
                notes
              )
            `,
            )
            .eq("workout_id", schedule.workout_id)
            .order("block_order");

          if (blocksError) {
            console.error("❌ Error fetching workout blocks:", blocksError);
          }

          return {
            success: true,
            has_workout: true,
            date: targetDate,
            schedule_id: schedule.id,
            workout_id: schedule.workout_id,
            workout_name: workoutToUse.name,
            workout_description: workoutToUse.description,
            difficulty: workoutToUse.difficulty,
            duration: workoutToUse.duration,
            equipment: workoutToUse.equipment,
            is_completed: schedule.is_completed || false,
            completed_at: schedule.completed_at,
            blocks: blocks || [],
            message: `Found workout: ${workoutToUse.name} scheduled for ${targetDate}`,
          };
        }

        return {
          success: true,
          has_workout: false,
          date: targetDate,
          message: `Schedule entry exists for ${targetDate} but no workout is assigned.`,
        };
      } catch (error) {
        console.error("❌ Error in get_scheduled_workout:", error);
        return {
          error: "Failed to get scheduled workout",
          details: error instanceof Error ? error.message : "Unknown error",
        };
      }

    case "reorder_workouts":
      try {
        const { client_id, date1, date2 } = args;
        console.log(`🔄 Reordering workouts: ${date1} <-> ${date2}`);

        // Call the reorder API endpoint
        const apiUrl =
          process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };

        // Add auth token if available
        if (authToken) {
          headers["Authorization"] = `Bearer ${authToken}`;
        }

        const reorderResponse = await fetch(`${apiUrl}/api/meadow-ai-reorder`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            client_id,
            date1,
            date2,
          }),
        });

        if (!reorderResponse.ok) {
          const errorData = await reorderResponse.json();
          return {
            error: errorData.error || "Failed to reorder workouts",
            details: errorData.details || "Unknown error",
          };
        }

        const reorderData = await reorderResponse.json();
        return {
          success: true,
          message: reorderData.message || "Successfully reordered workouts",
          date1: reorderData.date1,
          date2: reorderData.date2,
        };
      } catch (error) {
        console.error("❌ Error in reorder_workouts:", error);
        return {
          error: "Failed to reorder workouts",
          details: error instanceof Error ? error.message : "Unknown error",
        };
      }

    case "modify_exercise_sets":
      try {
        const {
          client_id,
          workout_id,
          workout_block_id,
          exercise_id,
          modification_type,
          modification_data,
        } = args;

        console.log("✏️ Modifying exercise sets using RPC:", {
          client_id,
          workout_id,
          workout_block_id,
          exercise_id,
          modification_type,
          modification_data,
        });

        // Use the existing database RPC function
        const { data: result, error: rpcError } = await supabase.rpc(
          "modify_exercise_sets",
          {
            p_client_id: client_id,
            p_workout_id: workout_id,
            p_workout_block_id: workout_block_id,
            p_exercise_id: exercise_id,
            p_modification_type: modification_type,
            p_modification_data: modification_data,
            p_apply_to_superset: false, // Default to false, can be made configurable
          },
        );

        if (rpcError) {
          console.error("❌ RPC Error:", rpcError);
          return {
            error: rpcError.message,
            details: "Database function failed",
          };
        }

        console.log("✅ RPC Success:", result);

        // Fallback: Some historical sets may have null exercise_id but a valid exercise_name.
        // If RPC indicates no sets found for exercise_id, try matching by exercise_name.
        if (
          result &&
          result.success === false &&
          typeof result.error === "string" &&
          result.error.includes("No existing sets found")
        ) {
          console.log(
            "⚠️ RPC reported no sets by exercise_id; attempting name-based fallback...",
          );

          // 1) Resolve the exercise name from exercise_library using the provided exercise_id
          const { data: libRow } = await supabase
            .from("exercise_library")
            .select("name")
            .eq("id", exercise_id)
            .single();

          const fallbackExerciseName = libRow?.name || null;
          if (!fallbackExerciseName) {
            return {
              success: false,
              error: "Exercise not found in exercise_library for fallback",
              exercise_id,
              workout_block_id: workout_block_id,
            };
          }

          // 2. Build robust variants for exercise_name matching and log them
          const base = String(fallbackExerciseName || "").toLowerCase();
          const variants = new Set<string>();
          variants.add(base);
          variants.add(base.replace(/-/g, " "));
          variants.add(base.replace(/\s+/g, "-"));
          // normalize common push-up spellings
          variants.add(base.replace(/push[- ]?ups?/g, "push up"));
          if (base.endsWith("s")) variants.add(base.slice(0, -1));
          if (base.endsWith("es")) variants.add(base.slice(0, -2));
          if (base.endsWith("ies")) variants.add(base.slice(0, -3) + "y");

          const likeClauses = Array.from(variants).map(
            (v) => `exercise_name.ilike.%${v}%`,
          );
          console.log("🔎 Fallback name variants:", Array.from(variants));

          // 3. Query sets by any variant within this block
          const { data: setsByName, error: nameQueryError } = await supabase
            .from("exercise_sets")
            .select("*")
            .eq("workout_block_id", workout_block_id)
            .or(likeClauses.join(","));

          if (nameQueryError) {
            return {
              success: false,
              error: `Fallback query failed: ${nameQueryError.message}`,
            };
          }

          console.log(
            "🔎 Fallback matched sets:",
            (setsByName || []).map((s: any) => ({
              id: s.id,
              name: s.exercise_name,
              set: s.set_number,
            })),
          );

          if (!setsByName || setsByName.length === 0) {
            return {
              success: false,
              error: `No sets found by name '${fallbackExerciseName}' in this block`,
              hint: "Ensure the search result maps to the exact displayed name",
            };
          }

          // 3. Apply the modification locally using the fetched sets
          let updatedSets: any[] = [];

          if (modification_type === "add_sets") {
            const setsToAdd = modification_data.sets_to_add || 1;
            const newSetNumber =
              Math.max(...setsByName.map((s: any) => s.set_number)) + 1;

            for (let i = 0; i < setsToAdd; i++) {
              const lastSet = setsByName[setsByName.length - 1];
              const newSet = {
                workout_block_id: workout_block_id,
                // Assign the exercise_id now so future operations work by ID
                exercise_id: exercise_id,
                exercise_name: lastSet.exercise_name,
                exercise_order: lastSet.exercise_order,
                set_number: newSetNumber + i,
                set_type: lastSet.set_type,
                reps: lastSet.reps,
                qty: lastSet.qty,
                qty_min: lastSet.qty_min,
                qty_max: lastSet.qty_max,
                qty_display: lastSet.qty_display,
                units: lastSet.units,
                rest_seconds: lastSet.rest_seconds,
                notes: lastSet.notes,
              };

              const { data: insertedSet, error: insertError } = await supabase
                .from("exercise_sets")
                .insert(newSet)
                .select()
                .single();
              if (insertError) {
                return {
                  error: `Fallback add set failed: ${insertError.message}`,
                };
              }
              updatedSets.push(insertedSet);
            }
          } else if (modification_type === "remove_sets") {
            const setsToRemove = modification_data.sets_to_remove || 1;
            if (setsByName.length <= setsToRemove) {
              return {
                error:
                  "Cannot remove all sets. At least 1 set must remain (fallback).",
              };
            }
            const setsToDelete = setsByName.slice(-setsToRemove);
            for (const set of setsToDelete) {
              const { error: delErr } = await supabase
                .from("exercise_sets")
                .delete()
                .eq("id", set.id);
              if (delErr) {
                return {
                  error: `Fallback remove set failed: ${delErr.message}`,
                };
              }
            }
          } else if (modification_type === "change_reps") {
            const newReps = modification_data.reps;
            if (!newReps)
              return { error: "New reps value required (fallback)" };
            for (const set of setsByName) {
              const { error: updErr } = await supabase
                .from("exercise_sets")
                .update({
                  reps: newReps,
                  qty: newReps,
                  qty_display: `${newReps} reps`,
                  // also stamp exercise_id for future reliability
                  exercise_id: exercise_id,
                })
                .eq("id", set.id);
              if (updErr) {
                return {
                  error: `Fallback change reps failed: ${updErr.message}`,
                };
              }
            }
          } else if (modification_type === "change_rest") {
            const newRest = modification_data.rest_seconds;
            if (newRest === undefined || newRest === null) {
              return { error: "New rest value required (fallback)" };
            }
            for (const set of setsByName) {
              const { error: updErr } = await supabase
                .from("exercise_sets")
                .update({ rest_seconds: newRest, exercise_id: exercise_id })
                .eq("id", set.id);
              if (updErr) {
                return {
                  error: `Fallback change rest failed: ${updErr.message}`,
                };
              }
            }
          } else {
            return { error: `Unknown modification type: ${modification_type}` };
          }

          return {
            success: true,
            modification_type: modification_type,
            exercise_id: exercise_id,
            workout_id: workout_id,
            workout_block_id: workout_block_id,
            sets_modified: updatedSets.length || setsByName.length,
            fallback_used: true,
            exercises_modified: [fallbackExerciseName],
            message: "Successfully modified sets using fallback by name",
          };
        }

        return {
          success: true,
          modification_type: modification_type,
          exercise_id: exercise_id,
          workout_id: workout_id,
          workout_block_id: workout_block_id,
          result: result,
          message: `Successfully modified exercise sets`,
        };
      } catch (error) {
        console.error("Error modifying exercise sets:", error);
        return { error: "Failed to modify exercise sets" };
      }

    case "detect_injury_risk_and_suggest_regression":
      try {
        const { client_id, pain_region, specific_exercise_name } = args;
        console.log(`🏥 Detecting injury risk for: ${pain_region}`);

        // Step 1: If specific exercise mentioned, search for it first
        if (specific_exercise_name) {
          const searchResponse = await fetch(
            `${
              process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000/"
            }api/search-exercises`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                clientId: client_id,
                query: specific_exercise_name,
                matchCount: 5,
              }),
            },
          );

          if (searchResponse.ok) {
            const searchData = await searchResponse.json();

            // For each found exercise, check coach_notes for risk_alerts
            for (const result of searchData.results || []) {
              const { data: exerciseLib, error: libError } = await supabase
                .from("exercise_library")
                .select("id, name, coach_notes, regression_id")
                .eq("id", result.exercise_id)
                .single();

              if (exerciseLib?.coach_notes?.risk_alerts) {
                const riskAlerts = exerciseLib.coach_notes.risk_alerts;
                const matchingAlert = riskAlerts.find(
                  (alert: any) => alert.region === pain_region,
                );

                if (matchingAlert && exerciseLib.regression_id) {
                  // Get regression exercise details
                  const { data: regressionEx } = await supabase
                    .from("exercise_library")
                    .select("id, name, equipment, difficulty")
                    .eq("id", exerciseLib.regression_id)
                    .single();

                  return {
                    success: true,
                    risk_detected: true,
                    problematic_exercise: {
                      id: exerciseLib.id,
                      name: exerciseLib.name,
                      workout_block_id: result.workout_block_id,
                      risk_alert: matchingAlert,
                    },
                    regression_option: regressionEx,
                    message: `Found ${exerciseLib.name} which may be causing ${pain_region} pain. Regression available: ${regressionEx?.name}`,
                    user_decision_required: true,
                  };
                }
              }
            }
          }
        }

        // Step 2: If no specific exercise or not found, scan entire program
        // Query database directly to get all exercises in client's program
        console.log(`🔍 Querying database directly for client's exercises...`);

        // First get all workout IDs for this client
        const { data: clientWorkouts, error: workoutError } = await supabase
          .from("client_schedule")
          .select("workout_id")
          .eq("client_id", client_id)
          .not("workout_id", "is", null);

        if (workoutError) {
          console.error("❌ Error querying client workouts:", workoutError);
          throw new Error("Failed to query client workouts");
        }

        const workoutIds = clientWorkouts?.map((w: any) => w.workout_id) || [];
        console.log(`🔍 Found ${workoutIds.length} workouts for client`);

        if (workoutIds.length === 0) {
          return {
            success: true,
            risk_detected: false,
            message: `No workouts found in your program.`,
          };
        }

        // Get all workout blocks for these workouts
        const { data: workoutBlocks, error: blockError } = await supabase
          .from("workout_blocks")
          .select("id")
          .in("workout_id", workoutIds);

        if (blockError) {
          console.error("❌ Error querying workout blocks:", blockError);
          throw new Error("Failed to query workout blocks");
        }

        const blockIds = workoutBlocks?.map((b: any) => b.id) || [];
        console.log(`🔍 Found ${blockIds.length} workout blocks`);

        if (blockIds.length === 0) {
          return {
            success: true,
            risk_detected: false,
            message: `No workout blocks found in your program.`,
          };
        }

        // Get all exercises in these blocks
        const { data: clientExercises, error: exerciseError } = await supabase
          .from("exercise_sets")
          .select(
            `
            exercise_id,
            exercise_name,
            workout_block_id,
            exercise_library!inner(
              id,
              name,
              coach_notes,
              regression_id
            )
          `,
          )
          .in("workout_block_id", blockIds);

        if (exerciseError) {
          console.error("❌ Error querying client exercises:", exerciseError);
          throw new Error("Failed to query client exercises");
        }

        console.log(
          `🔍 Database returned ${clientExercises?.length || 0} exercises`,
        );
        console.log(
          `🔍 First few exercises:`,
          clientExercises?.slice(0, 5).map((r: any) => r.exercise_name),
        );

        // Check if Cable Pancake is in the results
        const cablePancake = clientExercises?.find((r: any) =>
          r.exercise_name?.toLowerCase().includes("cable pancake"),
        );
        console.log(`🔍 Cable Pancake found:`, !!cablePancake);
        if (cablePancake) {
          console.log(`🔍 Cable Pancake details:`, cablePancake);
        }

        const potentialRisks = [];

        // Check each exercise for risk_alerts matching the pain region
        for (const result of clientExercises || []) {
          // Use the exercise_library data that's already joined
          const exerciseLib = result.exercise_library as any;

          if (exerciseLib?.coach_notes?.risk_alerts) {
            const riskAlerts = exerciseLib.coach_notes.risk_alerts;
            const matchingAlert = riskAlerts.find(
              (alert: any) => alert.region === pain_region,
            );

            if (matchingAlert && exerciseLib.regression_id) {
              // Get regression exercise details
              const { data: regressionEx } = await supabase
                .from("exercise_library")
                .select("id, name, equipment, difficulty")
                .eq("id", exerciseLib.regression_id)
                .single();

              potentialRisks.push({
                problematic_exercise: {
                  id: exerciseLib.id,
                  name: exerciseLib.name,
                  workout_block_id: result.workout_block_id,
                  risk_alert: matchingAlert,
                  severity: matchingAlert.severity,
                },
                regression_option: regressionEx,
              });
            }
          }
        }

        // Sort by severity and return the most severe one
        if (potentialRisks.length > 0) {
          const severityOrder: { [key: string]: number } = {
            high: 3,
            moderate: 2,
            low: 1,
          };
          potentialRisks.sort((a, b) => {
            const aSeverity =
              severityOrder[a.problematic_exercise.risk_alert.severity] || 0;
            const bSeverity =
              severityOrder[b.problematic_exercise.risk_alert.severity] || 0;
            return bSeverity - aSeverity;
          });

          const topRisk = potentialRisks[0];
          return {
            success: true,
            risk_detected: true,
            problematic_exercise: topRisk.problematic_exercise,
            regression_option: topRisk.regression_option,
            total_risks_found: potentialRisks.length,
            other_risky_exercises: potentialRisks
              .slice(1, 3)
              .map((r) => r.problematic_exercise.name),
            message: `Found ${topRisk.problematic_exercise.name} which may be causing ${pain_region} pain. Regression available: ${topRisk.regression_option?.name}`,
            user_decision_required: true,
          };
        }

        return {
          success: true,
          risk_detected: false,
          message: `No exercises found in your program with ${pain_region} risk alerts. Your pain may be from other factors.`,
        };
      } catch (error) {
        console.error(
          "❌ Error in detect_injury_risk_and_suggest_regression:",
          error,
        );
        return {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        };
      }

    case "replace_exercise_manual":
      try {
        const {
          client_id,
          workout_block_id,
          old_exercise_name,
          new_exercise_library_id,
        } = args;
        console.log(
          `🔄 Manually replacing exercise: ${old_exercise_name} with ${new_exercise_library_id}`,
        );

        // Get the new exercise details from exercise_library
        const { data: newExercise, error: newExError } = await supabase
          .from("exercise_library")
          .select("id, name, equipment, difficulty")
          .eq("id", new_exercise_library_id)
          .single();

        if (newExError || !newExercise) {
          return {
            success: false,
            error: `Failed to find new exercise: ${
              newExError?.message || "Exercise not found"
            }`,
          };
        }

        // Find all exercise_sets with the old exercise name in this workout block
        const { data: oldExerciseSets, error: oldSetsError } = await supabase
          .from("exercise_sets")
          .select("*")
          .eq("workout_block_id", workout_block_id)
          .ilike("exercise_name", old_exercise_name);

        if (oldSetsError) {
          return {
            success: false,
            error: `Failed to find old exercise sets: ${oldSetsError.message}`,
          };
        }

        if (!oldExerciseSets || oldExerciseSets.length === 0) {
          return {
            success: false,
            error: `No exercise sets found for "${old_exercise_name}" in workout block ${workout_block_id}`,
          };
        }

        // Update all exercise sets to use the new exercise (this effectively updates the workout block composition)
        const updatePromises = oldExerciseSets.map(async (set: any) => {
          const { error: updateError } = await supabase
            .from("exercise_sets")
            .update({
              exercise_id: new_exercise_library_id,
              exercise_name: newExercise.name,
            })
            .eq("id", set.id);

          if (updateError) {
            throw new Error(
              `Failed to update set ${set.id}: ${updateError.message}`,
            );
          }
        });

        await Promise.all(updatePromises);

        // Optional: refresh embeddings for the new exercise context in this block
        try {
          const embeddingResponse = await fetch(
            `${
              process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000/"
            }api/update-embedding`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                clientId: client_id,
                workoutBlockId: workout_block_id,
                exerciseNames: [newExercise.name],
              }),
            },
          );
          if (!embeddingResponse.ok) {
            const errText = await embeddingResponse.text();
            console.warn("⚠️ Embedding refresh (manual) failed:", errText);
          }
        } catch (embErr) {
          console.warn("⚠️ Embedding refresh (manual) error:", embErr);
        }

        return {
          success: true,
          old_exercise_name,
          new_exercise_name: newExercise.name,
          new_exercise_id: new_exercise_library_id,
          workout_block_id,
          sets_updated: oldExerciseSets.length,
          message: `Successfully replaced "${old_exercise_name}" with "${newExercise.name}" in ${oldExerciseSets.length} sets`,
        };
      } catch (error) {
        console.error("❌ Error in replace_exercise_manual:", error);
        return {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        };
      }

    default:
      return {
        error: `Unknown tool: ${toolName}`,
        available_tools: AVAILABLE_RPCS.map((rpc) => rpc.name),
      };
  }
}

export async function POST(request: NextRequest) {
  console.log("🎯 CHATTY CAT API CALLED");

  try {
    const {
      message,
      systemPrompt,
      conversationHistory,
      clientData,
      ragExamples,
    } = await request.json();

    console.log("=== CHATTY CAT REQUEST ===");
    console.log("message:", message);
    console.log("systemPrompt length:", systemPrompt?.length || 0);
    console.log("clientData exists:", !!clientData);
    console.log("clientData structure:", {
      hasClient: !!clientData?.client,
      hasProgramData: !!clientData?.programData,
      hasBreakdown: !!clientData?.programData?.programBreakdown,
      programName: clientData?.programData?.programDetails?.name,
      hasAssessmentData: !!clientData?.assessmentData,
      hasMobilityData: !!clientData?.mobilityData,
      assessmentDataKeys: clientData?.assessmentData
        ? Object.keys(clientData.assessmentData)
        : [],
      mobilityDataLength: clientData?.mobilityData?.length || 0,
    });
    console.log(
      "conversation history length:",
      conversationHistory?.length || 0,
    );
    console.log("RAG examples:", ragExamples?.length || 0);

    if (!message || !message.trim()) {
      return NextResponse.json(
        { error: "Message is required" },
        { status: 400 },
      );
    }

    // Create Supabase client with service role key (bypasses RLS, we filter by client_id manually)
    const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabaseAnonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseServiceKey || !supabaseAnonKey) {
      console.error("Missing Supabase configuration:", {
        hasUrl: !!supabaseUrl,
        hasServiceKey: !!supabaseServiceKey,
        hasAnonKey: !!supabaseAnonKey,
      });
      return NextResponse.json(
        { error: "Supabase configuration missing" },
        { status: 500 },
      );
    }

    // Verify user authentication from JWT token first
    const authHeader = request.headers.get("authorization");
    let userId: string | null = null;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      console.warn("No Authorization header found");
      return NextResponse.json(
        { error: "Unauthorized", details: "No authentication token provided" },
        { status: 401 },
      );
    }

    const token = authHeader.substring(7);

    // Create anon key client with token to verify JWT
    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    try {
      // Verify the token is valid and get user ID
      const {
        data: { user },
        error: authError,
      } = await authClient.auth.getUser();

      if (authError || !user) {
        console.error("Failed to authenticate user:", {
          error: authError,
          message: authError?.message,
          status: authError?.status,
          code: authError?.code,
        });
        return NextResponse.json(
          {
            error: "Unauthorized",
            details: authError?.message || "Invalid authentication token",
          },
          { status: 401 },
        );
      }
      userId = user.id;
      console.log(`✅ Authenticated user: ${userId}`);
    } catch (authErr: any) {
      console.error("Error during authentication:", {
        error: authErr,
        message: authErr?.message,
        stack: authErr?.stack,
      });
      return NextResponse.json(
        {
          error: "Unauthorized",
          details: authErr?.message || "Authentication failed",
        },
        { status: 401 },
      );
    }

    // Create service role client for database queries (bypasses RLS)
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    let coachIdForClient: string | null = null;
    if (userId) {
      const { data: crow } = await supabase
        .from("users")
        .select("coach")
        .eq("id", userId)
        .maybeSingle();
      coachIdForClient = crow?.coach ?? null;
    }

    // Build enhanced system prompt with client context
    let enhancedSystemPrompt =
      systemPrompt || "You are a helpful AI fitness coach.";

    // Add critical injury detection instruction at the top
    enhancedSystemPrompt += `\n\n🚨 CRITICAL INJURY DETECTION RULE 🚨\n`;
    enhancedSystemPrompt += `If user mentions ANY pain, discomfort, or injury (like "my back hurts", "back pain", "hurting", etc.), you MUST IMMEDIATELY call detect_injury_risk_and_suggest_regression function - DO NOT ask for more details first!\n`;

    // Add current date and time information
    const now = new Date();
    const currentDate = now.toISOString().split("T")[0]; // YYYY-MM-DD
    const currentDateFormatted = now.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    const currentTime = now.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
    });

    enhancedSystemPrompt += `\n\n=== CURRENT DATE & TIME ===\n`;
    enhancedSystemPrompt += `Today's Date: ${currentDateFormatted}\n`;
    enhancedSystemPrompt += `ISO Format: ${currentDate}\n`;
    enhancedSystemPrompt += `Current Time: ${currentTime}\n`;
    enhancedSystemPrompt += `\n📅 IMPORTANT: When user says "today", "tomorrow", "this week", etc., use this date to calculate the target date.\n`;
    enhancedSystemPrompt += `- Today = ${currentDate}\n`;
    enhancedSystemPrompt += `- Tomorrow = ${
      new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().split("T")[0]
    }\n`;
    enhancedSystemPrompt += `- Yesterday = ${
      new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().split("T")[0]
    }\n`;

    if (clientData) {
      enhancedSystemPrompt += `\n\n=== CURRENT CLIENT CONTEXT ===\n`;
      enhancedSystemPrompt += `Client: ${
        clientData.client?.full_name || "Unknown"
      }\n`;
      enhancedSystemPrompt += `Client ID: ${
        clientData.client?.id || "Unknown"
      }\n`;
      enhancedSystemPrompt += `Email: ${
        clientData.client?.email || "Unknown"
      }\n`;
      enhancedSystemPrompt += `\n⚠️ IMPORTANT: When calling search_exercises_vector, modify_exercise_sets, or get_scheduled_workout, use client_id = "${clientData.client?.id}"\n`;
      enhancedSystemPrompt += `\n🚨 CRITICAL: EXERCISE MODIFICATION WORKFLOW\n`;
      enhancedSystemPrompt += `1. Call search_exercises_vector to find exercises\n`;
      enhancedSystemPrompt += `2. Each search result now includes an 'exercise_id' field\n`;
      enhancedSystemPrompt += `3. ALWAYS use the 'exercise_id' field from search results when calling modify_exercise_sets\n`;
      enhancedSystemPrompt += `4. NEVER use the embedding row ID - use the actual exercise_id from search results\n`;
      enhancedSystemPrompt += `\n`;

      if (clientData.programData) {
        enhancedSystemPrompt += `\nCURRENT PROGRAM:\n`;
        enhancedSystemPrompt += `- Program: ${
          clientData.programData.programDetails?.name || "Unknown Program"
        }\n`;
        enhancedSystemPrompt += `- Type: ${
          clientData.programData.isPersonalized ? "Personalized" : "Template"
        }\n`;
        enhancedSystemPrompt += `- Assigned: ${new Date(
          clientData.programData.assignedDate,
        ).toLocaleDateString()}\n`;
        enhancedSystemPrompt += `- Start Date: ${new Date(
          clientData.programData.startDate,
        ).toLocaleDateString()}\n`;
        enhancedSystemPrompt += `- Days per Week: ${
          clientData.programData.programDetails?.days_per_week || "Unknown"
        }\n`;
        enhancedSystemPrompt += `- Duration: ${
          clientData.programData.programDetails?.duration_min || "Unknown"
        } min\n`;
        enhancedSystemPrompt += `- Program ID: ${clientData.programData.programId}\n`;
      }

      if (clientData.assessmentData) {
        enhancedSystemPrompt += `\nCLIENT ASSESSMENT: Available (use for context about goals, limitations, preferences)\n`;
      }

      if (clientData.mobilityData && clientData.mobilityData.length > 0) {
        enhancedSystemPrompt += `\nMOBILITY DATA: Available (${clientData.mobilityData.length} assessments)\n`;
      }

      if (clientData.scheduleData && clientData.scheduleData.schedule) {
        enhancedSystemPrompt += `\n📅 WORKOUT SCHEDULE (This Week & Previous Week):\n`;
        enhancedSystemPrompt += `IMPORTANT: Today is ${currentDate} (${currentDateFormatted.split(",")[0]}).\n`;
        enhancedSystemPrompt += `"This Week" refers to the 7 days starting from today (${clientData.scheduleData.thisWeekStart} to ${clientData.scheduleData.thisWeekEnd}).\n`;
        enhancedSystemPrompt += `"Previous Week" refers to the 7 days before today (${clientData.scheduleData.previousWeekStart} to ${clientData.scheduleData.previousWeekEnd}).\n`;
        enhancedSystemPrompt += `You can use reorder_workouts(client_id, date1, date2) to swap workouts between dates.\n`;
        enhancedSystemPrompt += `Dates must be in ISO format (YYYY-MM-DD).\n`;
        enhancedSystemPrompt += `Example: If user says "swap Monday and Wednesday", use the dates from the schedule below.\n\n`;

        // Format schedule for display, clearly separating this week and previous week
        const scheduleEntries = Object.entries(
          clientData.scheduleData.schedule,
        ).sort(([dateA], [dateB]) => dateA.localeCompare(dateB));

        if (scheduleEntries.length > 0) {
          // Separate into this week and previous week
          const thisWeekEntries: [string, any][] = [];
          const previousWeekEntries: [string, any][] = [];

          scheduleEntries.forEach(([date, entry]: [string, any]) => {
            if (
              date >= clientData.scheduleData.thisWeekStart &&
              date <= clientData.scheduleData.thisWeekEnd
            ) {
              thisWeekEntries.push([date, entry]);
            } else if (
              date >= clientData.scheduleData.previousWeekStart &&
              date <= clientData.scheduleData.previousWeekEnd
            ) {
              previousWeekEntries.push([date, entry]);
            }
          });

          if (previousWeekEntries.length > 0) {
            enhancedSystemPrompt += `**Previous Week (${clientData.scheduleData.previousWeekStart} to ${clientData.scheduleData.previousWeekEnd}):**\n`;
            previousWeekEntries.forEach(([date, entry]: [string, any]) => {
              const dateObj = new Date(date + "T00:00:00");
              const dayName = dateObj.toLocaleDateString("en-US", {
                weekday: "short",
              });
              const workoutInfo = entry.is_rest_day
                ? "Rest Day"
                : entry.workout_name || "Workout";
              enhancedSystemPrompt += `- ${date} (${dayName}): ${workoutInfo}\n`;
            });
            enhancedSystemPrompt += `\n`;
          }

          if (thisWeekEntries.length > 0) {
            enhancedSystemPrompt += `**This Week (${clientData.scheduleData.thisWeekStart} to ${clientData.scheduleData.thisWeekEnd}):**\n`;
            thisWeekEntries.forEach(([date, entry]: [string, any]) => {
              const dateObj = new Date(date + "T00:00:00");
              const dayName = dateObj.toLocaleDateString("en-US", {
                weekday: "short",
              });
              const workoutInfo = entry.is_rest_day
                ? "Rest Day"
                : entry.workout_name || "Workout";
              const isToday = date === currentDate ? " (TODAY)" : "";
              enhancedSystemPrompt += `- ${date} (${dayName})${isToday}: ${workoutInfo}\n`;
            });
          }
        }
      }
    }

    enhancedSystemPrompt += `\n\n=== WORKOUT REORDERING ===\n`;
    enhancedSystemPrompt += `When users want to swap or reorder workouts between dates (e.g., "swap Monday and Wednesday", "move Tuesday's workout to Friday"):\n`;
    enhancedSystemPrompt += `1. Use the schedule data provided above to find the exact dates (YYYY-MM-DD format)\n`;
    enhancedSystemPrompt += `2. Call reorder_workouts(client_id, date1, date2) with the ISO format dates\n`;
    enhancedSystemPrompt += `3. The function will swap workouts between the two dates\n`;
    enhancedSystemPrompt += `4. If one date is empty, it will move the workout to that date\n`;
    enhancedSystemPrompt += `5. Always confirm the swap/move with the user before executing\n`;
    enhancedSystemPrompt += `\nExample:\n`;
    enhancedSystemPrompt += `- User: "Swap Monday and Wednesday workouts"\n`;
    enhancedSystemPrompt += `- Find Monday's date from schedule (e.g., 2025-01-13)\n`;
    enhancedSystemPrompt += `- Find Wednesday's date from schedule (e.g., 2025-01-15)\n`;
    enhancedSystemPrompt += `- Call: reorder_workouts(client_id, "2025-01-13", "2025-01-15")\n`;

    enhancedSystemPrompt += `\n\n=== IMPORTANT NOTES ===\n`;
    enhancedSystemPrompt += `- Always start with get_client_program_structure to understand the current program\n`;
    enhancedSystemPrompt += `- Use get_current_program_info when asked about program name or details\n`;
    enhancedSystemPrompt += `- Use specific function calls for any program modifications\n`;
    enhancedSystemPrompt += `- Provide detailed explanations of changes and their benefits\n`;
    enhancedSystemPrompt += `- Consider the client's context when making recommendations\n`;

    enhancedSystemPrompt += `\n\n🏥 INJURY RISK DETECTION & EXERCISE REGRESSION\n`;
    enhancedSystemPrompt += `🚨 CRITICAL: When a user mentions ANY pain, discomfort, or injury, you MUST immediately call detect_injury_risk_and_suggest_regression!\n`;
    enhancedSystemPrompt += `\nTrigger phrases that REQUIRE injury detection:\n`;
    enhancedSystemPrompt += `- "my back hurts" / "back pain" / "back is hurting"\n`;
    enhancedSystemPrompt += `- "my knee hurts" / "knee pain" / "knee is hurting"\n`;
    enhancedSystemPrompt += `- "my shoulder hurts" / "shoulder pain" / "shoulder is hurting"\n`;
    enhancedSystemPrompt += `- "my hip hurts" / "hip pain" / "hip is hurting"\n`;
    enhancedSystemPrompt += `- "my ankle hurts" / "ankle pain" / "ankle is hurting"\n`;
    enhancedSystemPrompt += `- "pain" / "hurting" / "discomfort" / "injury"\n`;
    enhancedSystemPrompt += `\nProcess:\n`;
    enhancedSystemPrompt += `1. IMMEDIATELY call detect_injury_risk_and_suggest_regression with:\n`;
    enhancedSystemPrompt += `   - client_id: "${clientData.client?.id}"\n`;
    enhancedSystemPrompt += `   - pain_region: (extract from user message: "back" → "low_back", "knee" → "knee", etc.)\n`;
    enhancedSystemPrompt += `   - specific_exercise_name: (if user mentions specific exercise)\n`;
    enhancedSystemPrompt += `2. If a risky exercise is found:\n`;
    enhancedSystemPrompt += `   - Explain the risk_alert description to the user\n`;
    enhancedSystemPrompt += `   - Present the regression option\n`;
    enhancedSystemPrompt += `   - Ask if they want to replace it\n`;
    enhancedSystemPrompt += `3. If user confirms replacement (says "yes", "sure", "replace it", etc.):\n`;
    enhancedSystemPrompt += `   - IMMEDIATELY call replace_exercise_manual with EXACT values from detect_injury_risk result:\n`;
    enhancedSystemPrompt += `     - client_id: "${clientData.client?.id}"\n`;
    enhancedSystemPrompt += `     - workout_block_id: (EXACT workout_block_id from problematic_exercise in detect_injury_risk result)\n`;
    enhancedSystemPrompt += `     - old_exercise_name: (EXACT name from problematic_exercise in detect_injury_risk result)\n`;
    enhancedSystemPrompt += `     - new_exercise_library_id: (EXACT id from regression_option in detect_injury_risk result)\n`;
    enhancedSystemPrompt += `   - CRITICAL: Use the EXACT values returned by detect_injury_risk_and_suggest_regression\n`;
    enhancedSystemPrompt += `   - DO NOT use placeholder values like "workout_block_id_from_previous_step"\n`;
    enhancedSystemPrompt += `   - DO NOT call search_exercises_vector or get_exercise_alternatives again\n`;
    enhancedSystemPrompt += `   - You already have all the information needed from detect_injury_risk_and_suggest_regression\n`;
    enhancedSystemPrompt += `   - After successful replacement, DO NOT check if the exercise is still in the program\n`;
    enhancedSystemPrompt += `   - Simply confirm the replacement was successful and move on\n`;
    enhancedSystemPrompt += `\nExamples:\n`;
    enhancedSystemPrompt += `- "Hey my back hurts" → IMMEDIATELY call detect_injury_risk_and_suggest_regression(client_id, "low_back")\n`;
    enhancedSystemPrompt += `- "My low back is hurting" → IMMEDIATELY call detect_injury_risk_and_suggest_regression(client_id, "low_back")\n`;
    enhancedSystemPrompt += `- "Cable pancakes are hurting my back" → IMMEDIATELY call detect_injury_risk_and_suggest_regression(client_id, "low_back", "cable pancakes")\n`;
    enhancedSystemPrompt += `- "I have knee pain during squats" → IMMEDIATELY call detect_injury_risk_and_suggest_regression(client_id, "knee", "squats")\n`;
    enhancedSystemPrompt += `- User says "Yes" to replacement → IMMEDIATELY call replace_exercise_manual(client_id, workout_block_id, old_exercise_name, new_exercise_library_id)\n`;
    enhancedSystemPrompt += `- Example: If detect_injury_risk returns:\n`;
    enhancedSystemPrompt += `  problematic_exercise: { name: "Cable Pancake", workout_block_id: "f4425783-1349-43d3-8207-cb7cab77c4d2" }\n`;
    enhancedSystemPrompt += `  regression_option: { id: "1210c899-e3c2-4f24-bd9f-a1305f33e305" }\n`;
    enhancedSystemPrompt += `  → Call replace_exercise_manual(client_id, "f4425783-1349-43d3-8207-cb7cab77c4d2", "Cable Pancake", "1210c899-e3c2-4f24-bd9f-a1305f33e305")\n`;
    enhancedSystemPrompt += `- After successful replacement, respond with: "Perfect! I've successfully replaced [old exercise] with [new exercise] in your program."\n`;
    enhancedSystemPrompt += `- DO NOT search for the old exercise again or check if it's still there\n`;
    enhancedSystemPrompt += `\n🚨 DO NOT ask for more details - immediately analyze their program for risky exercises!\n`;
    enhancedSystemPrompt += `\n🚨 CRITICAL: DATA FLOW FROM INJURY DETECTION TO REPLACEMENT\n`;
    enhancedSystemPrompt += `When calling replace_exercise_manual after detect_injury_risk_and_suggest_regression:\n`;
    enhancedSystemPrompt += `- Use EXACT values from the detect_injury_risk result\n`;
    enhancedSystemPrompt += `- workout_block_id: problematic_exercise.workout_block_id (NOT a placeholder!)\n`;
    enhancedSystemPrompt += `- old_exercise_name: problematic_exercise.name (NOT a placeholder!)\n`;
    enhancedSystemPrompt += `- new_exercise_library_id: regression_option.id (NOT a placeholder!)\n`;
    enhancedSystemPrompt += `- NEVER use placeholder values like "workout_block_id_from_previous_step"\n`;
    enhancedSystemPrompt += `\n🚨 CRITICAL: AFTER EXERCISE REPLACEMENT\n`;
    enhancedSystemPrompt += `When replace_exercise_manual returns success:\n`;
    enhancedSystemPrompt += `- DO NOT call search_exercises_vector to check if the old exercise is still there\n`;
    enhancedSystemPrompt += `- DO NOT call get_exercise_alternatives\n`;
    enhancedSystemPrompt += `- Simply confirm the replacement was successful\n`;
    enhancedSystemPrompt += `- Example response: "Perfect! I've successfully replaced Cable Pancake with Yoga Ball Rollout in your program."\n`;

    enhancedSystemPrompt += `\n\n🚨 CRITICAL: PROGRAM NAME QUESTIONS\n`;
    enhancedSystemPrompt += `When users ask about their program name or details (like "What's my program called?", "What program am I on?", "Tell me about my program"):\n`;
    enhancedSystemPrompt += `- ALWAYS call get_current_program_info(client_id) to get the most up-to-date information\n`;
    enhancedSystemPrompt += `- DO NOT rely on cached data from clientData.programData - it may be outdated\n`;
    enhancedSystemPrompt += `- This function will:\n`;
    enhancedSystemPrompt += `  * Check program_assignments table for the user's current assignment\n`;
    enhancedSystemPrompt += `  * Query either programs or programs_personalized table based on which ID is present\n`;
    enhancedSystemPrompt += `  * Return comprehensive program details including name, type, goals, etc.\n`;
    enhancedSystemPrompt += `  * Handle cases where no program is assigned with appropriate messaging\n\n`;
    enhancedSystemPrompt += `Examples:\n`;
    enhancedSystemPrompt += `- "What's my program called?" → Call get_current_program_info(client_id)\n`;
    enhancedSystemPrompt += `- "What program am I doing?" → Call get_current_program_info(client_id)\n`;
    enhancedSystemPrompt += `- "Tell me about my workout program" → Call get_current_program_info(client_id)\n`;
    enhancedSystemPrompt += `- "What type of program do I have?" → Call get_current_program_info(client_id)\n`;
    enhancedSystemPrompt += `- "What is my program called?" → Call get_current_program_info(client_id)\n`;

    // Add RAG examples if available
    if (ragExamples && ragExamples.length > 0) {
      enhancedSystemPrompt += `\n🔍 LEARNING FROM PAST INTERACTIONS:\n`;
      enhancedSystemPrompt += `Here are relevant examples from past conversations that were corrected/improved:\n\n`;

      ragExamples.forEach((example: any, index: number) => {
        enhancedSystemPrompt += `Example ${index + 1} (Relevance: ${(
          example.relevanceScore * 100
        ).toFixed(0)}%):\n`;

        // Find corrected AI messages and their context
        const correctedExamples = example.messages.filter(
          (msg: any) => msg.type === "ai" && msg.wasCorrected,
        );

        correctedExamples.forEach((correctedMsg: any) => {
          // Find the user message that preceded this AI response
          const msgIndex = example.messages.findIndex(
            (m: any) => m.id === correctedMsg.id,
          );
          const userMsg = msgIndex > 0 ? example.messages[msgIndex - 1] : null;

          if (userMsg && userMsg.type === "user") {
            enhancedSystemPrompt += `User asked: "${userMsg.content}"\n`;
            if (correctedMsg.originalContent) {
              enhancedSystemPrompt += `Original AI response: "${correctedMsg.originalContent}"\n`;
            }
            enhancedSystemPrompt += `Improved response: "${correctedMsg.content}"\n`;
            if (correctedMsg.toolsUsed && correctedMsg.toolsUsed.length > 0) {
              enhancedSystemPrompt += `Tools used: ${correctedMsg.toolsUsed.join(
                ", ",
              )}\n`;
            }
            if (correctedMsg.editLogic) {
              enhancedSystemPrompt += `Training logic: ${correctedMsg.editLogic}\n`;
            }
            enhancedSystemPrompt += `\n`;
          }
        });
      });

      enhancedSystemPrompt += `Use these examples to understand how to better respond to similar questions.\n\n`;
    }

    // Build messages array
    const messages: any[] = [
      {
        role: "system",
        content: enhancedSystemPrompt,
      },
    ];

    // Add conversation history if provided (with validation)
    if (conversationHistory && conversationHistory.length > 0) {
      console.log(
        "Raw conversation history:",
        conversationHistory.map((msg: any) => ({
          type: msg.type,
          role: msg.role,
          hasContent: !!msg.content,
          contentLength: msg.content?.length,
        })),
      );

      const validHistory = conversationHistory
        .slice(-10) // Keep last 10 messages for context
        .filter((msg: any) => msg && (msg.role || msg.type) && msg.content) // Include messages with role OR type
        .map((msg: any) => ({
          role:
            msg.role === "ai" || msg.type === "ai"
              ? "assistant"
              : msg.role === "user" || msg.type === "user"
                ? "user"
                : msg.role || msg.type, // Convert message types to roles
          content: msg.content,
        }));

      console.log(
        "Adding conversation history:",
        validHistory.length,
        "messages",
      );
      console.log("Valid history sample:", validHistory.slice(0, 2));
      messages.push(...validHistory);
    }

    // Add current message
    messages.push({
      role: "user",
      content: message,
    });

    let secondCompletion: OpenAI.Chat.Completions.ChatCompletion | undefined;
    let thirdCompletion: OpenAI.Chat.Completions.ChatCompletion | undefined;

    let completion;
    try {
      completion = await getOpenAI().chat.completions.create({
        model: "gpt-4o", // Using the most capable model
        messages,
        tools: FUNCTION_TOOLS,
        tool_choice: "auto", // Let AI decide when to use tools
        max_tokens: 1500,
        temperature: 0.7, // Balanced creativity and accuracy
      });
    } catch (openaiError: any) {
      console.error("OpenAI API Error:", openaiError);
      return NextResponse.json(
        {
          content:
            "I'm having trouble connecting to the AI service right now. Please try again in a moment.",
          error: "OpenAI API error",
          details: openaiError?.message || "Unknown error",
        },
        { status: 500 },
      );
    }

    {
      const u = usageFromOpenAICompletion(completion.usage);
      recordAiUsage({
        source: "client_mobile",
        module: "meadow_ai_chat",
        coachUserId: coachIdForClient,
        endUserId: userId,
        model: completion.model ?? "gpt-4o",
        promptTokens: u.promptTokens,
        completionTokens: u.completionTokens,
        totalTokens: u.totalTokens,
      });
    }

    const response = completion.choices[0]?.message;
    if (!response) {
      console.error("No response from OpenAI");
      return NextResponse.json(
        {
          content:
            "I received an empty response from the AI service. Please try again.",
          error: "Empty response from OpenAI",
        },
        { status: 500 },
      );
    }

    let content = response?.content || "";
    let toolsUsed: string[] = [];
    let toolResults: any[] = [];

    // Handle tool calls with proper OpenAI function calling flow
    if (response?.tool_calls && response.tool_calls.length > 0) {
      console.log(
        `🔧 AI called ${response.tool_calls.length} tool(s), executing and getting AI's response...`,
      );

      // Execute all tool calls
      for (const toolCall of response.tool_calls) {
        if (toolCall.type !== "function") continue;
        const toolName = toolCall.function.name;
        const toolArgs = JSON.parse(toolCall.function.arguments);

        toolsUsed.push(toolName);

        try {
          const result = await executeTool(
            toolName,
            toolArgs,
            clientData,
            supabase,
            token,
          );
          toolResults.push({
            tool_call_id: toolCall.id,
            tool: toolName,
            args: toolArgs,
            result: result,
          });

          console.log(`✅ Tool ${toolName} executed successfully`);
        } catch (error) {
          console.error(`❌ Error executing tool ${toolName}:`, error);
          toolResults.push({
            tool_call_id: toolCall.id,
            tool: toolName,
            args: toolArgs,
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      }

      // SECOND AI CALL: Send tool results back to AI for it to formulate a response
      console.log(
        `🤖 Making second AI call with ${toolResults.length} tool result(s)...`,
      );

      // Build messages array with tool results
      const messagesWithToolResults = [
        ...messages,
        response, // Include the AI's first response with tool_calls
        ...toolResults.map((toolResult) => ({
          role: "tool" as const,
          tool_call_id: toolResult.tool_call_id,
          content: JSON.stringify(toolResult.result || toolResult.error),
        })),
      ];

      // Second AI call - AI sees tool results and can call more functions OR formulate answer
      try {
        secondCompletion = await getOpenAI().chat.completions.create({
          model: "gpt-4o",
          messages: messagesWithToolResults,
          tools: FUNCTION_TOOLS, // Allow AI to call more functions (e.g., modify_exercise_sets after search)
          max_tokens: 1500,
          temperature: 0.7,
        });
      } catch (openaiError: any) {
        console.error("OpenAI API Error (second call):", openaiError);
        content =
          "I'm having trouble processing the tool results. Please try again.";
        toolsUsed = [];
        toolResults = [];
        return NextResponse.json({
          content,
          toolsUsed,
          toolResults,
          error: "OpenAI API error on second call",
        });
      }

      if (secondCompletion) {
        const u = usageFromOpenAICompletion(secondCompletion.usage);
        recordAiUsage({
          source: "client_mobile",
          module: "meadow_ai_chat",
          coachUserId: coachIdForClient,
          endUserId: userId,
          model: secondCompletion.model ?? "gpt-4o",
          promptTokens: u.promptTokens,
          completionTokens: u.completionTokens,
          totalTokens: u.totalTokens,
        });
      }

      const secondResponse = secondCompletion.choices[0]?.message;
      if (!secondResponse) {
        console.error("No response from OpenAI (second call)");
        content =
          "I received an empty response after processing the tools. Please try again.";
        return NextResponse.json({
          content,
          toolsUsed,
          toolResults,
          error: "Empty response from OpenAI (second call)",
        });
      }

      // Check if AI wants to call MORE functions (e.g., modify_exercise_sets after getting search results)
      if (secondResponse?.tool_calls && secondResponse.tool_calls.length > 0) {
        console.log(
          `🔧 AI called ${secondResponse.tool_calls.length} MORE tool(s) after seeing results...`,
        );

        const secondToolResults = [];
        for (const toolCall of secondResponse.tool_calls) {
          if (toolCall.type !== "function") continue;
          const toolName = toolCall.function.name;
          const toolArgs = JSON.parse(toolCall.function.arguments);
          toolsUsed.push(toolName);

          try {
            const result = await executeTool(
              toolName,
              toolArgs,
              clientData,
              supabase,
              token,
            );
            secondToolResults.push({
              tool_call_id: toolCall.id,
              tool: toolName,
              args: toolArgs,
              result: result,
            });
            toolResults.push({
              tool_call_id: toolCall.id,
              tool: toolName,
              args: toolArgs,
              result,
            });
            console.log(`✅ Tool ${toolName} executed successfully`);
          } catch (error) {
            console.error(`❌ Error executing tool ${toolName}:`, error);
            secondToolResults.push({
              tool_call_id: toolCall.id,
              tool: toolName,
              args: toolArgs,
              error: error instanceof Error ? error.message : "Unknown error",
            });
            toolResults.push({
              tool_call_id: toolCall.id,
              tool: toolName,
              args: toolArgs,
              error: error instanceof Error ? error.message : "Unknown error",
            });
          }
        }

        // THIRD AI CALL: Send second batch of tool results back to AI
        console.log(
          `🤖 Making third AI call with ${secondToolResults.length} additional tool result(s)...`,
        );
        const messagesWithSecondToolResults = [
          ...messagesWithToolResults,
          secondResponse, // Include the AI's second response with tool_calls
          ...secondToolResults.map((toolResult) => ({
            role: "tool" as const,
            tool_call_id: toolResult.tool_call_id,
            content: JSON.stringify(toolResult.result || toolResult.error),
          })),
        ];

        try {
          thirdCompletion = await getOpenAI().chat.completions.create({
            model: "gpt-4o",
            messages: messagesWithSecondToolResults,
            max_tokens: 1500,
            temperature: 0.7,
          });
        } catch (openaiError: any) {
          console.error("OpenAI API Error (third call):", openaiError);
          content =
            "I'm having trouble formulating a response after processing the tools. Please try again.";
          return NextResponse.json({
            content,
            toolsUsed,
            toolResults,
            error: "OpenAI API error on third call",
          });
        }

        if (thirdCompletion) {
          const u = usageFromOpenAICompletion(thirdCompletion.usage);
          recordAiUsage({
            source: "client_mobile",
            module: "meadow_ai_chat",
            coachUserId: coachIdForClient,
            endUserId: userId,
            model: thirdCompletion.model ?? "gpt-4o",
            promptTokens: u.promptTokens,
            completionTokens: u.completionTokens,
            totalTokens: u.totalTokens,
          });
        }

        content =
          thirdCompletion.choices[0]?.message?.content ||
          "I completed the action but couldn't formulate a response.";
        console.log(
          `✅ AI formulated final response after executing modifications`,
        );
      } else {
        // No more tool calls - use AI's response from second call
        content =
          secondResponse?.content ||
          "I processed the information but couldn't formulate a response.";
        console.log(`✅ AI formulated response based on tool results`);
      }
    } else {
      // No tool calls - use AI's direct response
      content =
        response?.content ||
        "I'm here to help! What would you like to know about your fitness program?";
    }

    // Extract mentioned RPC functions from response text
    const mentionedRPCs = content
      ? AVAILABLE_RPCS.filter((rpc) =>
          content.toLowerCase().includes(rpc.name.toLowerCase()),
        ).map((rpc) => rpc.name)
      : [];

    const allRPCs = [...new Set([...toolsUsed, ...mentionedRPCs])];

    // Generate simulated RAG context for testing
    const ragContext = generateSimulatedRAGContext(
      message,
      clientData,
      toolsUsed,
    );

    // Ensure content is never empty
    if (!content || content.trim() === "") {
      console.error("Content is empty, using fallback message");
      content =
        "I'm sorry, I couldn't generate a response. Please try rephrasing your question or try again in a moment.";
    }

    return NextResponse.json({
      content,
      toolsUsed,
      toolResults,
      simulatedRPCs: allRPCs,
      ragContext,
      ragExamplesUsed: ragExamples?.length || 0,
      ragExamples: ragExamples || [],
      clientContext: {
        hasClient: !!clientData?.client,
        hasProgram: !!clientData?.programData,
        hasAssessment: !!clientData?.assessmentData,
        hasMobility: !!clientData?.mobilityData,
      },
    });
  } catch (error: any) {
    console.error("Chatty Cat API Error:", error);
    return NextResponse.json(
      { error: "Failed to generate response", details: error.message },
      { status: 500 },
    );
  }
}

// Generate simulated RAG context for demonstration purposes
function generateSimulatedRAGContext(
  message: string,
  clientData: any,
  toolsUsed: string[],
) {
  const messageLower = message.toLowerCase();
  const ragContext: any = {
    query: message,
    retrievedDocuments: [],
    contextSources: [],
    relevanceScore: Math.random() * 0.4 + 0.6, // Random score between 0.6-1.0
    timestamp: new Date().toISOString(),
  };

  // Simulate different types of RAG retrieval based on message content
  if (messageLower.includes("exercise") || messageLower.includes("workout")) {
    ragContext.retrievedDocuments.push({
      type: "exercise_database",
      content:
        "Exercise library containing 500+ exercises with instructions, muscle targets, and variations",
      relevance: 0.9,
      source: "internal_exercise_db",
    });

    ragContext.contextSources.push(
      "Exercise Database",
      "Movement Patterns Library",
    );
  }

  if (messageLower.includes("program") || messageLower.includes("plan")) {
    ragContext.retrievedDocuments.push({
      type: "program_template",
      content:
        "Training program templates for different goals: strength, hypertrophy, conditioning",
      relevance: 0.85,
      source: "program_library",
    });

    ragContext.contextSources.push(
      "Program Templates",
      "Training Methodologies",
    );
  }

  if (clientData?.client) {
    ragContext.retrievedDocuments.push({
      type: "client_history",
      content: `Previous interactions and progress data for ${clientData.client.full_name}`,
      relevance: 0.95,
      source: "client_database",
    });

    ragContext.contextSources.push("Client History", "Personal Context");
  }

  if (toolsUsed.length > 0) {
    ragContext.retrievedDocuments.push({
      type: "function_documentation",
      content: `Documentation for functions: ${toolsUsed.join(", ")}`,
      relevance: 0.8,
      source: "api_docs",
    });

    ragContext.contextSources.push("API Documentation");
  }

  // Add some fitness knowledge if relevant
  if (
    messageLower.includes("rep") ||
    messageLower.includes("set") ||
    messageLower.includes("weight")
  ) {
    ragContext.retrievedDocuments.push({
      type: "training_science",
      content:
        "Research on rep ranges, set volumes, and progressive overload principles",
      relevance: 0.75,
      source: "scientific_literature",
    });

    ragContext.contextSources.push("Training Science", "Exercise Physiology");
  }

  return ragContext;
}
