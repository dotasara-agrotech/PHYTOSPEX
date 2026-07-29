package com.dotasara.phytospex.data.local

import androidx.room.Database
import androidx.room.RoomDatabase

@Database(entities = [ResultEntity::class, PlotEntity::class], version = 2, exportSchema = false)
abstract class PhytospexDatabase : RoomDatabase() {
    abstract fun resultDao(): ResultDao
    abstract fun plotDao(): PlotDao
}
