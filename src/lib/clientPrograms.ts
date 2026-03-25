/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const -- copied Meadow parity code for standalone playground */
import { createClient as createServerClient } from "@/utils/supabase/server";
import { createClient as createBrowserClient } from "@/utils/supabase/client";

type SupabaseClientLike =
  | ReturnType<typeof createServerClient>
  | ReturnType<typeof createBrowserClient>;

export interface ClientProgramDayWithWorkout {
  day: number;
  position: number | null;
  is_rest_day: boolean | null;
  workout_id: string | null;
  workouts: {
    id: string;
    name: string;
    difficulty: string | null;
    equipment: string | null;
    duration: string | null;
    lastModified: string | null;
    cover_photo?: string | null;
  } | null;
}

export interface GroupedProgramWorkoutsByDay {
  [day: number]: ClientProgramDayWithWorkout[];
}

/**
 * Fetch all client program days for a given program_id, including joined workout details.
 * Ordered by day asc, then position asc.
 */
export async function getClientProgramWorkoutsByProgramId(
  supabase: SupabaseClientLike,
  programId: string
): Promise<ClientProgramDayWithWorkout[]> {
  const { data, error } = await (supabase as any)
    .from("client_program_days")
    .select(
      "day, position, is_rest_day, workout_id, workouts ( id, name, difficulty, equipment, duration, lastModified, cover_photo )"
    )
    .eq("program_id", programId)
    .order("day", { ascending: true })
    .order("position", { ascending: true });

  if (error) throw error;
  return (data as ClientProgramDayWithWorkout[]) || [];
}

/**
 * Convenience helper to return data grouped by day number.
 */
export async function getClientProgramWorkoutsGroupedByDay(
  supabase: SupabaseClientLike,
  programId: string
): Promise<GroupedProgramWorkoutsByDay> {
  const rows = await getClientProgramWorkoutsByProgramId(supabase, programId);
  const grouped: GroupedProgramWorkoutsByDay = {};
  for (const row of rows) {
    if (!grouped[row.day]) grouped[row.day] = [];
    grouped[row.day].push(row);
  }
  return grouped;
}

export interface WorkoutSummary {
  id: string;
  name: string;
  difficulty: string | null;
  equipment: string | null;
  duration: string | null;
  lastModified: string | null;
  cover_photo?: string | null;
}

/**
 * Fetch available workouts to assign. Currently returns all workouts ordered by lastModified desc.
 */
export async function getAvailableWorkouts(
  supabase: SupabaseClientLike,
  _coachId?: string
): Promise<WorkoutSummary[]> {
  const { data, error } = await (supabase as any)
    .from("workouts")
    .select(
      "id, name, difficulty, equipment, duration, lastModified, cover_photo"
    )
    .order("lastModified", { ascending: false });

  if (error) throw error;
  return (data as WorkoutSummary[]) || [];
}
