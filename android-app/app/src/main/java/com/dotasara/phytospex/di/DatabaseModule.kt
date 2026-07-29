package com.dotasara.phytospex.di

import android.content.Context
import androidx.room.Room
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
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

    @Provides
    @Singleton
    fun provideDatabase(@ApplicationContext context: Context): PhytospexDatabase =
        Room.databaseBuilder(context, PhytospexDatabase::class.java, "phytospex.db")
            .addMigrations(MIGRATION_1_2)
            .fallbackToDestructiveMigration()
            .build()

    @Provides
    fun provideResultDao(db: PhytospexDatabase): ResultDao = db.resultDao()

    @Provides
    fun providePlotDao(db: PhytospexDatabase): PlotDao = db.plotDao()
}
