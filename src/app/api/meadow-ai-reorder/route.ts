import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function POST(request: NextRequest) {
  try {
    // Verify authentication
    const authHeader = request.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return NextResponse.json(
        { error: "Unauthorized", details: "No authentication token provided" },
        { status: 401 }
      );
    }

    const token = authHeader.substring(7);
    const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabaseAnonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseServiceKey || !supabaseAnonKey) {
      return NextResponse.json(
        { error: "Supabase configuration missing" },
        { status: 500 }
      );
    }

    // Verify the token and get user ID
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

    const {
      data: { user },
      error: authError,
    } = await authClient.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        {
          error: "Unauthorized",
          details: authError?.message || "Invalid authentication token",
        },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { client_id, date1, date2 } = body;

    if (!client_id || !date1 || !date2) {
      return NextResponse.json(
        { error: "Missing required parameters: client_id, date1, date2" },
        { status: 400 }
      );
    }

    // Verify that the client_id matches the authenticated user
    if (user.id !== client_id) {
      return NextResponse.json(
        { error: "Forbidden", details: "Client ID does not match authenticated user" },
        { status: 403 }
      );
    }

    // Create service role client for database operations
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    console.log("🔄 Reordering workouts:", { client_id, date1, date2 });

    // Fetch schedule entries for both dates
    const { data: schedule1, error: error1 } = await supabase
      .from("client_schedule")
      .select("*")
      .eq("client_id", client_id)
      .eq("date", date1)
      .order("created_at", { ascending: false })
      .limit(1);

    if (error1) {
      console.error("Error fetching schedule for date1:", error1);
      return NextResponse.json(
        { error: "Failed to fetch schedule for first date" },
        { status: 500 }
      );
    }

    const { data: schedule2, error: error2 } = await supabase
      .from("client_schedule")
      .select("*")
      .eq("client_id", client_id)
      .eq("date", date2)
      .order("created_at", { ascending: false })
      .limit(1);

    if (error2) {
      console.error("Error fetching schedule for date2:", error2);
      return NextResponse.json(
        { error: "Failed to fetch schedule for second date" },
        { status: 500 }
      );
    }

    const entry1 = schedule1?.[0];
    const entry2 = schedule2?.[0];

    // Clean up duplicates for both dates first
    for (const date of [date1, date2]) {
      const { data: duplicates, error: duplicateError } = await supabase
        .from("client_schedule")
        .select("id, created_at")
        .eq("client_id", client_id)
        .eq("date", date)
        .order("created_at", { ascending: false });

      if (!duplicateError && duplicates && duplicates.length > 1) {
        const toDelete = duplicates.slice(1);
        for (const duplicate of toDelete) {
          await supabase
            .from("client_schedule")
            .delete()
            .eq("id", duplicate.id);
        }
      }
    }

    // Swap the workouts
    if (entry1 && entry2) {
      // Both dates have entries - swap them
      const tempWorkoutId = entry1.workout_id;
      const tempIsRestDay = entry1.is_rest_day;
      const tempNotes = entry1.notes;

      // Update entry1 with entry2's data
      const { error: update1Error } = await supabase
        .from("client_schedule")
        .update({
          workout_id: entry2.workout_id,
          is_rest_day: entry2.is_rest_day,
          notes: entry2.notes,
        })
        .eq("id", entry1.id);

      if (update1Error) {
        console.error("Error updating entry1:", update1Error);
        return NextResponse.json(
          { error: "Failed to update first date" },
          { status: 500 }
        );
      }

      // Update entry2 with entry1's data
      const { error: update2Error } = await supabase
        .from("client_schedule")
        .update({
          workout_id: tempWorkoutId,
          is_rest_day: tempIsRestDay,
          notes: tempNotes,
        })
        .eq("id", entry2.id);

      if (update2Error) {
        console.error("Error updating entry2:", update2Error);
        return NextResponse.json(
          { error: "Failed to update second date" },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        message: `Successfully swapped workouts between ${date1} and ${date2}`,
        date1: {
          date: date1,
          workout_id: entry2.workout_id,
          is_rest_day: entry2.is_rest_day,
        },
        date2: {
          date: date2,
          workout_id: tempWorkoutId,
          is_rest_day: tempIsRestDay,
        },
      });
    } else if (entry1 && !entry2) {
      // Only date1 has an entry - move it to date2
      const { error: insertError } = await supabase
        .from("client_schedule")
        .insert({
          client_id: client_id,
          date: date2,
          workout_id: entry1.workout_id,
          is_rest_day: entry1.is_rest_day,
          notes: entry1.notes,
        });

      if (insertError) {
        console.error("Error inserting entry for date2:", insertError);
        return NextResponse.json(
          { error: "Failed to create entry for second date" },
          { status: 500 }
        );
      }

      // Clear date1
      const { error: deleteError } = await supabase
        .from("client_schedule")
        .delete()
        .eq("id", entry1.id);

      if (deleteError) {
        console.error("Error deleting entry1:", deleteError);
        return NextResponse.json(
          { error: "Failed to clear first date" },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        message: `Successfully moved workout from ${date1} to ${date2}`,
        date1: { date: date1, workout_id: null, is_rest_day: true },
        date2: {
          date: date2,
          workout_id: entry1.workout_id,
          is_rest_day: entry1.is_rest_day,
        },
      });
    } else if (!entry1 && entry2) {
      // Only date2 has an entry - move it to date1
      const { error: insertError } = await supabase
        .from("client_schedule")
        .insert({
          client_id: client_id,
          date: date1,
          workout_id: entry2.workout_id,
          is_rest_day: entry2.is_rest_day,
          notes: entry2.notes,
        });

      if (insertError) {
        console.error("Error inserting entry for date1:", insertError);
        return NextResponse.json(
          { error: "Failed to create entry for first date" },
          { status: 500 }
        );
      }

      // Clear date2
      const { error: deleteError } = await supabase
        .from("client_schedule")
        .delete()
        .eq("id", entry2.id);

      if (deleteError) {
        console.error("Error deleting entry2:", deleteError);
        return NextResponse.json(
          { error: "Failed to clear second date" },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        message: `Successfully moved workout from ${date2} to ${date1}`,
        date1: {
          date: date1,
          workout_id: entry2.workout_id,
          is_rest_day: entry2.is_rest_day,
        },
        date2: { date: date2, workout_id: null, is_rest_day: true },
      });
    } else {
      // Neither date has an entry
      return NextResponse.json({
        success: true,
        message: `Both dates are empty, no changes made`,
        date1: { date: date1, workout_id: null, is_rest_day: true },
        date2: { date: date2, workout_id: null, is_rest_day: true },
      });
    }
  } catch (error) {
    console.error("Error in reorder endpoint:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
