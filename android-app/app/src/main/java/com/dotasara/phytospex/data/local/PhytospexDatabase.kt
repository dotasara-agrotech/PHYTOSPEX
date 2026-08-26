package com.dotasara.phytospex.data.local

import androidx.room.Database
import androidx.room.RoomDatabase

// v3 (F21): outbox columns on `results`. v4 adds `syncFailedAt`, the terminal state a
// permanently-rejected scan needs so it stops being retried for ever. Every version
// bump needs a Migration in DatabaseModule — there is no destructive fallback to
// catch a missed one, by design.
//
// exportSchema stays FALSE, and not by preference (F27). Turning it on is a two-line
// change and it does not build: Room 2.8.4's schema writer is compiled against
// kotlinx-serialization 1.8, and KSP runs inside the Kotlin 2.1.0 compiler, which
// carries an older core — so `kspDebugKotlin` dies with AbstractMethodError on
// GeneratedSerializer.typeParametersSerializers before it writes a single file.
// Aligning the app's own kotlinx-serialization does nothing; the losing copy is the
// compiler's. The fix is the Kotlin/KSP bump in F33, which is deliberately held
// behind the F28-F30 suites. Until then scripts/ops/check-room-migrations.js guards
// what it can from source alone: the chain, and that every migration is registered.
@Database(entities = [ResultEntity::class, PlotEntity::class], version = 4, exportSchema = false)
abstract class PhytospexDatabase : RoomDatabase() {
    abstract fun resultDao(): ResultDao
    abstract fun plotDao(): PlotDao
}
