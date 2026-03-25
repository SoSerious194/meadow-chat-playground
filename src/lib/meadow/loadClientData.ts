/* eslint-disable @typescript-eslint/no-explicit-any -- ported from DragonMobile meadowChatRagService.loadClientData */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface Client {
  id: string;
  full_name: string | null;
  email: string | null;
}

export interface ClientData {
  client: Client;
  programData: any;
  assessmentData: any;
  mobilityData: any;
  scheduleData?: any;
}

async function getCurrentUserCoachId(
  sb: SupabaseClient,
): Promise<string | null> {
  try {
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (user) {
      const { data: userData } = await sb
        .from("users")
        .select("coach")
        .eq("id", user.id)
        .single();

      return userData?.coach || null;
    }
    return null;
  } catch (error) {
    console.error("Error getting current user coach ID:", error);
    return null;
  }
}

export async function loadClientData(
  sb: SupabaseClient,
  clientId: string,
): Promise<ClientData | null> {
  try {
    console.log("Loading data for client:", clientId);

    // Get client details
    const { data: client, error: clientError } = await sb
      .from("users")
      .select("id, full_name, email")
      .eq("id", clientId)
      .single();

    if (clientError) {
      console.error("Error fetching client:", clientError);
      return null;
    }

    // 1. Get form responses (general assessment)
    const { data: formResponse, error: formError } = await sb
      .from("form_responses")
      .select("responses")
      .eq("client_id", clientId)
      .order("submitted_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (formError && formError.code !== "PGRST116") {
      console.error("Error fetching form response:", formError);
    }

    // 2. Get mobility assessments
    const { data: mobilityData, error: mobilityError } = await sb
      .from("mobilityassessments")
      .select("joint, side, min_angle, date")
      .eq("email", client.email || "")
      .order("date", { ascending: false });

    if (mobilityError) {
      console.error("Error fetching mobility data:", mobilityError);
    }

    // Group mobility data by date and get the most recent
    let latestMobilityAssessments: any[] = [];
    if (mobilityData && mobilityData.length > 0) {
      const latestDate = mobilityData[0].date;
      latestMobilityAssessments = mobilityData.filter(
        (m) => m.date === latestDate,
      );
    }

    // 3. Get client's program assignment and program details
    let programData = null;
    try {
      const coachId = await getCurrentUserCoachId(sb);
      if (!coachId) {
        throw new Error("No coach ID found");
      }

      const { data: programAssignments, error: programError } = await sb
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

      if (
        programAssignments &&
        programAssignments.length > 0 &&
        !programError
      ) {
        const assignment = programAssignments[0];
        const isPersonalized = !!assignment.personalized_program_id;
        const programId =
          assignment.program_id || assignment.personalized_program_id;

        // Fetch program details from the appropriate table
        let programDetails: any = null;
        if (isPersonalized && programId) {
          const { data: personalizedProgram, error: personalizedError } =
            await sb
              .from("programs_personalized")
              .select(
                "id, name, image, level, goal, days_per_week, duration_min",
              )
              .eq("id", programId)
              .single();

          if (!personalizedError && personalizedProgram) {
            programDetails = personalizedProgram;
          }
        } else if (programId) {
          const { data: regularProgram, error: regularError } = await sb
            .from("programs")
            .select("id, name, image, level, goal, days_per_week, duration_min")
            .eq("id", programId)
            .single();

          if (!regularError && regularProgram) {
            programDetails = regularProgram;
          }
        }

        programData = {
          assignmentId: assignment.id,
          programId: programId,
          assignedDate: assignment.assigned_at,
          startDate: assignment.start_date,
          repeat: assignment.repeat,
          personalizedProgramId: assignment.personalized_program_id,
          isPersonalized: isPersonalized,
          programDetails: programDetails,
          programBreakdown: null as any,
        };

        // Load full program breakdown for AI search functionality
        try {
          const programId =
            assignment.program_id || assignment.personalized_program_id;
          const daysTableName = isPersonalized
            ? "client_program_days"
            : "program_days";

          // Get program days
          let query = sb
            .from(daysTableName)
            .select("day, position, is_rest_day, tags, notes, workout_id")
            .eq("program_id", programId || "")
            .order("day", { ascending: true })
            .order("position", { ascending: true });

          // Add client_id filter for personalized programs
          if (isPersonalized) {
            query = query.eq("client_id", clientId);
          }

          const { data: programDays, error: daysError } = await query;

          if (!daysError && programDays) {
            // Get workout IDs
            const workoutIds = programDays
              .filter((day) => day.workout_id)
              .map((day) => day.workout_id);

            // Fetch all workout data
            const workoutData: Record<string, any> = {};

            for (const workoutId of workoutIds) {
              try {
                // Get workout basic info
                const { data: workout } = await sb
                  .from("workouts")
                  .select(
                    "id, name, difficulty, equipment, duration, description",
                  )
                  .eq("id", workoutId || "")
                  .single();

                // Get workout blocks
                const { data: blocks } = await sb
                  .from("workout_blocks")
                  .select("*")
                  .eq("workout_id", workoutId || "")
                  .order("order_index", { ascending: true });

                // Get exercise sets for all blocks
                const blockIds = (blocks || []).map((b) => b.id);
                let allSets: any[] = [];

                if (blockIds.length > 0) {
                  const { data: sets } = await sb
                    .from("exercise_sets")
                    .select("*")
                    .in("workout_block_id", blockIds)
                    .order("exercise_order", { ascending: true })
                    .order("set_number", { ascending: true });

                  allSets = sets || [];
                }

                // Organize blocks with their exercises (grouped by exercise name)
                const blocksWithExercises = (blocks || []).map((block: any) => {
                  const blockSets = allSets.filter(
                    (set) => set.workout_block_id === block.id,
                  );

                  // Group sets by exercise name
                  const exerciseGroups: Record<string, any[]> = {};
                  blockSets.forEach((set) => {
                    const key = `${set.exercise_name}_${set.exercise_order}`;
                    if (!exerciseGroups[key]) {
                      exerciseGroups[key] = [];
                    }
                    exerciseGroups[key].push(set);
                  });

                  // Convert to exercise array with all sets
                  const exercises = Object.values(exerciseGroups)
                    .map((sets) => ({
                      exercise_name: sets[0].exercise_name,
                      exercise_id: sets[0].exercise_id,
                      exercise_order: sets[0].exercise_order,
                      sets: sets.map((set) => ({
                        set_number: set.set_number,
                        set_type: set.set_type,
                        reps: set.reps,
                        qty: set.qty,
                        qty_min: set.qty_min,
                        qty_max: set.qty_max,
                        qty_display: set.qty_display,
                        units: set.units,
                        rest_seconds: set.rest_seconds,
                        notes: set.notes,
                      })),
                    }))
                    .sort(
                      (a, b) =>
                        (a.exercise_order || 0) - (b.exercise_order || 0),
                    );

                  return {
                    ...block,
                    block_name: block.name,
                    block_type: block.type,
                    exercises: exercises,
                  };
                });

                workoutData[workoutId || ""] = {
                  ...workout,
                  workout_name: workout?.name,
                  blocks: blocksWithExercises,
                };
              } catch (workoutError) {
                console.error(
                  `Error fetching workout ${workoutId}:`,
                  workoutError,
                );
              }
            }

            // Organize data by day for AI consumption
            const daysArray = programDays.map((day) => ({
              day: day.day,
              position: day.position,
              is_rest_day: day.is_rest_day,
              tags: day.tags,
              notes: day.notes,
              workouts:
                day.workout_id && workoutData[day.workout_id]
                  ? [workoutData[day.workout_id]]
                  : [],
            }));

            // Add breakdown to programData
            programData.programBreakdown = {
              days: daysArray,
            };

            console.log("Program breakdown loaded for AI:", {
              totalDays: daysArray.length,
              totalWorkouts: Object.keys(workoutData).length,
              sampleExercises: daysArray
                .slice(0, 2)
                .map((d) =>
                  d.workouts.flatMap(
                    (w) =>
                      w.blocks?.flatMap((b: any) =>
                        b.exercises
                          ?.slice(0, 2)
                          .map((e: any) => e.exercise_name),
                      ) || [],
                  ),
                )
                .flat(),
            });
          }
        } catch (breakdownError) {
          console.error("Error loading program breakdown:", breakdownError);
        }
      } else {
        console.log("No program assignment found for client");
      }
    } catch (programErr) {
      console.error("Error loading program assignment:", programErr);
    }

    // 4. Get workout schedule for this week and previous week
    let scheduleData = null;
    try {
      const now = new Date();
      // Use UTC to avoid timezone issues
      const today = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );

      // Calculate "this week" as the 7 days starting from today (Sunday to Saturday)
      // "Previous week" is the 7 days before that
      const thisWeekStart = new Date(today);
      const thisWeekEnd = new Date(today);
      thisWeekEnd.setUTCDate(today.getUTCDate() + 6); // Today + 6 days = 7 days total

      const previousWeekStart = new Date(today);
      previousWeekStart.setUTCDate(today.getUTCDate() - 7); // 7 days before today
      const previousWeekEnd = new Date(today);
      previousWeekEnd.setUTCDate(today.getUTCDate() - 1); // Yesterday (end of previous week)

      // Fetch from previous week start to this week end (14 days total)
      const startDateStr = previousWeekStart.toISOString().split("T")[0];
      const endDateStr = thisWeekEnd.toISOString().split("T")[0];

      // Store the current date and week boundaries for the AI
      const currentDateStr = today.toISOString().split("T")[0];
      const thisWeekStartStr = thisWeekStart.toISOString().split("T")[0];
      const thisWeekEndStr = thisWeekEnd.toISOString().split("T")[0];
      const previousWeekStartStr = previousWeekStart
        .toISOString()
        .split("T")[0];
      const previousWeekEndStr = previousWeekEnd.toISOString().split("T")[0];

      // Fetch schedule entries for this week and previous week
      const { data: scheduleEntries, error: scheduleError } = await sb
        .from("client_schedule")
        .select(
          `
            date,
            workout_id,
            is_rest_day,
            notes,
            workouts (
              id,
              name
            )
          `,
        )
        .eq("client_id", clientId)
        .gte("date", startDateStr)
        .lte("date", endDateStr)
        .order("date", { ascending: true });

      if (!scheduleError && scheduleEntries) {
        // Organize by date
        const scheduleByDate: Record<string, any> = {};
        scheduleEntries.forEach((entry) => {
          const w = entry.workouts as
            | { name?: string }
            | { name?: string }[]
            | null
            | undefined;
          const workoutName = Array.isArray(w)
            ? (w[0]?.name ?? null)
            : (w?.name ?? null);
          scheduleByDate[entry.date] = {
            date: entry.date,
            workout_id: entry.workout_id,
            workout_name: workoutName,
            is_rest_day: entry.is_rest_day,
            notes: entry.notes,
          };
        });

        scheduleData = {
          startDate: startDateStr,
          endDate: endDateStr,
          schedule: scheduleByDate,
          currentDate: currentDateStr,
          thisWeekStart: thisWeekStartStr,
          thisWeekEnd: thisWeekEndStr,
          previousWeekStart: previousWeekStartStr,
          previousWeekEnd: previousWeekEndStr,
        };
      }
    } catch (scheduleErr) {
      console.error("Error loading schedule data:", scheduleErr);
    }

    // 5. Set the client data
    const clientData: ClientData = {
      client,
      programData: programData || null,
      assessmentData: formResponse?.responses || null,
      mobilityData: latestMobilityAssessments || null,
      scheduleData: scheduleData || null,
    };

    console.log("Client data loaded successfully:", {
      hasProgram: !!programData,
      hasAssessment: !!formResponse?.responses,
      hasMobility: latestMobilityAssessments.length > 0,
      hasSchedule: !!scheduleData,
    });

    return clientData;
  } catch (err) {
    console.error("Error loading client data:", err);
    return null;
  }
}
