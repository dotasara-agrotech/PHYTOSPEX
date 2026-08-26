package com.dotasara.phytospex.di

import android.content.Context
import androidx.room.Room
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.work.WorkManager
import com.dotasara.phytospex.data.local.PhytospexDatabase
import com.dotasara.phytospex.data.local.PlotDao
import com.dotasara.phytospex.data.local.ResultDao
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object DatabaseModule {

    // v1 → v2 adds the `plots` table (keeps existing results, unlike destructive fallback).
    private val MIGRATION_1_2 = object : Migration(1, 2) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL(
                "CREATE TABLE IF NOT EXISTS `plots` (`id` TEXT NOT NULL, `name` TEXT NOT NULL, " +
                    "`crop` TEXT NOT NULL, `lat` REAL, `lon` REAL, `areaAcres` REAL, `note` TEXT, " +
                    "`createdAtMs` INTEGER NOT NULL, PRIMARY KEY(`id`))",
            )
        }
    }

    // v2 → v3 turns `results` into the sync outbox (F21). Rows that predate this
    // migration have syncedAt = NULL, i.e. they enter the outbox and get uploaded
    // — which is right: under the old fire-and-forget client nobody can say
    // whether they ever arrived. The portal deduplicates on the scan id, so
    // re-sending one that did arrive is harmless.
    private val MIGRATION_2_3 = object : Migration(2, 3) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("ALTER TABLE `results` ADD COLUMN `syncedAt` INTEGER")
            db.execSQL("ALTER TABLE `results` ADD COLUMN `syncAttempts` INTEGER NOT NULL DEFAULT 0")
            db.execSQL("ALTER TABLE `results` ADD COLUMN `lastSyncError` TEXT")
        }
    }

    // v3 → v4 gives a permanently-failed upload somewhere to go. Before this,
    // "waiting in the outbox" and "will never be accepted" were the same state
    // (syncedAt IS NULL), so a rejected scan was retried for ever and, once
    // twenty of them collected at the head of the oldest-first batch, every scan
    // taken afterwards became invisible to the drain. Existing rows migrate to
    // NULL, i.e. still queued — which is right: nothing has given up on them yet.
    private val MIGRATION_3_4 = object : Migration(3, 4) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("ALTER TABLE `results` ADD COLUMN `syncFailedAt` INTEGER")
        }
    }

    @Provides
    @Singleton
    fun provideDatabase(@ApplicationContext context: Context): PhytospexDatabase =
        Room.databaseBuilder(context, PhytospexDatabase::class.java, "phytospex.db")
            .addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4)
            // Deliberately NO fallbackToDestructiveMigration (F27). It used to sit
            // right here next to an explicit migration, which reads as belt-and-braces
            // and is the opposite: it means the first schema bump that ships without a
            // migration silently erases every scan a farmer has ever taken, with no
            // error and no way back. Crashing on a missing migration is the kinder
            // failure — it fails in our testing, not on their soil data.
            .build()

    @Provides
    fun provideResultDao(db: PhytospexDatabase): ResultDao = db.resultDao()

    @Provides
    fun providePlotDao(db: PhytospexDatabase): PlotDao = db.plotDao()

    /**
     * Resolved lazily via [WorkManager.getInstance], which triggers the on-demand
     * initialisation in `PhytospexApp` — injecting it keeps `ResultsRepository`
     * testable without a real WorkManager.
     */
    @Provides
    @Singleton
    fun provideWorkManager(@ApplicationContext context: Context): WorkManager =
        WorkManager.getInstance(context)
}
