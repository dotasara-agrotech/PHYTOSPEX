package com.dotasara.phytospex.data.local;

import android.database.Cursor;
import android.os.CancellationSignal;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.room.CoroutinesRoom;
import androidx.room.EntityInsertionAdapter;
import androidx.room.RoomDatabase;
import androidx.room.RoomSQLiteQuery;
import androidx.room.SharedSQLiteStatement;
import androidx.room.util.CursorUtil;
import androidx.room.util.DBUtil;
import androidx.sqlite.db.SupportSQLiteStatement;
import java.lang.Class;
import java.lang.Exception;
import java.lang.Object;
import java.lang.Override;
import java.lang.String;
import java.lang.SuppressWarnings;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Callable;
import javax.annotation.processing.Generated;
import kotlin.Unit;
import kotlin.coroutines.Continuation;
import kotlinx.coroutines.flow.Flow;

@Generated("androidx.room.RoomProcessor")
@SuppressWarnings({"unchecked", "deprecation"})
public final class ResultDao_Impl implements ResultDao {
  private final RoomDatabase __db;

  private final EntityInsertionAdapter<ResultEntity> __insertionAdapterOfResultEntity;

  private final SharedSQLiteStatement __preparedStmtOfDelete;

  public ResultDao_Impl(@NonNull final RoomDatabase __db) {
    this.__db = __db;
    this.__insertionAdapterOfResultEntity = new EntityInsertionAdapter<ResultEntity>(__db) {
      @Override
      @NonNull
      protected String createQuery() {
        return "INSERT OR REPLACE INTO `results` (`id`,`createdAtMs`,`score`,`headline`,`crop`,`deviceSerial`,`json`) VALUES (?,?,?,?,?,?,?)";
      }

      @Override
      protected void bind(@NonNull final SupportSQLiteStatement statement,
          @NonNull final ResultEntity entity) {
        statement.bindString(1, entity.getId());
        statement.bindLong(2, entity.getCreatedAtMs());
        statement.bindLong(3, entity.getScore());
        statement.bindString(4, entity.getHeadline());
        statement.bindString(5, entity.getCrop());
        if (entity.getDeviceSerial() == null) {
          statement.bindNull(6);
        } else {
          statement.bindString(6, entity.getDeviceSerial());
        }
        statement.bindString(7, entity.getJson());
      }
    };
    this.__preparedStmtOfDelete = new SharedSQLiteStatement(__db) {
      @Override
      @NonNull
      public String createQuery() {
        final String _query = "DELETE FROM results WHERE id = ?";
        return _query;
      }
    };
  }

  @Override
  public Object upsert(final ResultEntity entity, final Continuation<? super Unit> $completion) {
    return CoroutinesRoom.execute(__db, true, new Callable<Unit>() {
      @Override
      @NonNull
      public Unit call() throws Exception {
        __db.beginTransaction();
        try {
          __insertionAdapterOfResultEntity.insert(entity);
          __db.setTransactionSuccessful();
          return Unit.INSTANCE;
        } finally {
          __db.endTransaction();
        }
      }
    }, $completion);
  }

  @Override
  public Object delete(final String id, final Continuation<? super Unit> $completion) {
    return CoroutinesRoom.execute(__db, true, new Callable<Unit>() {
      @Override
      @NonNull
      public Unit call() throws Exception {
        final SupportSQLiteStatement _stmt = __preparedStmtOfDelete.acquire();
        int _argIndex = 1;
        _stmt.bindString(_argIndex, id);
        try {
          __db.beginTransaction();
          try {
            _stmt.executeUpdateDelete();
            __db.setTransactionSuccessful();
            return Unit.INSTANCE;
          } finally {
            __db.endTransaction();
          }
        } finally {
          __preparedStmtOfDelete.release(_stmt);
        }
      }
    }, $completion);
  }

  @Override
  public Flow<List<ResultEntity>> observeAll() {
    final String _sql = "SELECT * FROM results ORDER BY createdAtMs DESC";
    final RoomSQLiteQuery _statement = RoomSQLiteQuery.acquire(_sql, 0);
    return CoroutinesRoom.createFlow(__db, false, new String[] {"results"}, new Callable<List<ResultEntity>>() {
      @Override
      @NonNull
      public List<ResultEntity> call() throws Exception {
        final Cursor _cursor = DBUtil.query(__db, _statement, false, null);
        try {
          final int _cursorIndexOfId = CursorUtil.getColumnIndexOrThrow(_cursor, "id");
          final int _cursorIndexOfCreatedAtMs = CursorUtil.getColumnIndexOrThrow(_cursor, "createdAtMs");
          final int _cursorIndexOfScore = CursorUtil.getColumnIndexOrThrow(_cursor, "score");
          final int _cursorIndexOfHeadline = CursorUtil.getColumnIndexOrThrow(_cursor, "headline");
          final int _cursorIndexOfCrop = CursorUtil.getColumnIndexOrThrow(_cursor, "crop");
          final int _cursorIndexOfDeviceSerial = CursorUtil.getColumnIndexOrThrow(_cursor, "deviceSerial");
          final int _cursorIndexOfJson = CursorUtil.getColumnIndexOrThrow(_cursor, "json");
          final List<ResultEntity> _result = new ArrayList<ResultEntity>(_cursor.getCount());
          while (_cursor.moveToNext()) {
            final ResultEntity _item;
            final String _tmpId;
            _tmpId = _cursor.getString(_cursorIndexOfId);
            final long _tmpCreatedAtMs;
            _tmpCreatedAtMs = _cursor.getLong(_cursorIndexOfCreatedAtMs);
            final int _tmpScore;
            _tmpScore = _cursor.getInt(_cursorIndexOfScore);
            final String _tmpHeadline;
            _tmpHeadline = _cursor.getString(_cursorIndexOfHeadline);
            final String _tmpCrop;
            _tmpCrop = _cursor.getString(_cursorIndexOfCrop);
            final String _tmpDeviceSerial;
            if (_cursor.isNull(_cursorIndexOfDeviceSerial)) {
              _tmpDeviceSerial = null;
            } else {
              _tmpDeviceSerial = _cursor.getString(_cursorIndexOfDeviceSerial);
            }
            final String _tmpJson;
            _tmpJson = _cursor.getString(_cursorIndexOfJson);
            _item = new ResultEntity(_tmpId,_tmpCreatedAtMs,_tmpScore,_tmpHeadline,_tmpCrop,_tmpDeviceSerial,_tmpJson);
            _result.add(_item);
          }
          return _result;
        } finally {
          _cursor.close();
        }
      }

      @Override
      protected void finalize() {
        _statement.release();
      }
    });
  }

  @Override
  public Object getById(final String id, final Continuation<? super ResultEntity> $completion) {
    final String _sql = "SELECT * FROM results WHERE id = ?";
    final RoomSQLiteQuery _statement = RoomSQLiteQuery.acquire(_sql, 1);
    int _argIndex = 1;
    _statement.bindString(_argIndex, id);
    final CancellationSignal _cancellationSignal = DBUtil.createCancellationSignal();
    return CoroutinesRoom.execute(__db, false, _cancellationSignal, new Callable<ResultEntity>() {
      @Override
      @Nullable
      public ResultEntity call() throws Exception {
        final Cursor _cursor = DBUtil.query(__db, _statement, false, null);
        try {
          final int _cursorIndexOfId = CursorUtil.getColumnIndexOrThrow(_cursor, "id");
          final int _cursorIndexOfCreatedAtMs = CursorUtil.getColumnIndexOrThrow(_cursor, "createdAtMs");
          final int _cursorIndexOfScore = CursorUtil.getColumnIndexOrThrow(_cursor, "score");
          final int _cursorIndexOfHeadline = CursorUtil.getColumnIndexOrThrow(_cursor, "headline");
          final int _cursorIndexOfCrop = CursorUtil.getColumnIndexOrThrow(_cursor, "crop");
          final int _cursorIndexOfDeviceSerial = CursorUtil.getColumnIndexOrThrow(_cursor, "deviceSerial");
          final int _cursorIndexOfJson = CursorUtil.getColumnIndexOrThrow(_cursor, "json");
          final ResultEntity _result;
          if (_cursor.moveToFirst()) {
            final String _tmpId;
            _tmpId = _cursor.getString(_cursorIndexOfId);
            final long _tmpCreatedAtMs;
            _tmpCreatedAtMs = _cursor.getLong(_cursorIndexOfCreatedAtMs);
            final int _tmpScore;
            _tmpScore = _cursor.getInt(_cursorIndexOfScore);
            final String _tmpHeadline;
            _tmpHeadline = _cursor.getString(_cursorIndexOfHeadline);
            final String _tmpCrop;
            _tmpCrop = _cursor.getString(_cursorIndexOfCrop);
            final String _tmpDeviceSerial;
            if (_cursor.isNull(_cursorIndexOfDeviceSerial)) {
              _tmpDeviceSerial = null;
            } else {
              _tmpDeviceSerial = _cursor.getString(_cursorIndexOfDeviceSerial);
            }
            final String _tmpJson;
            _tmpJson = _cursor.getString(_cursorIndexOfJson);
            _result = new ResultEntity(_tmpId,_tmpCreatedAtMs,_tmpScore,_tmpHeadline,_tmpCrop,_tmpDeviceSerial,_tmpJson);
          } else {
            _result = null;
          }
          return _result;
        } finally {
          _cursor.close();
          _statement.release();
        }
      }
    }, $completion);
  }

  @Override
  public Object latest(final Continuation<? super ResultEntity> $completion) {
    final String _sql = "SELECT * FROM results ORDER BY createdAtMs DESC LIMIT 1";
    final RoomSQLiteQuery _statement = RoomSQLiteQuery.acquire(_sql, 0);
    final CancellationSignal _cancellationSignal = DBUtil.createCancellationSignal();
    return CoroutinesRoom.execute(__db, false, _cancellationSignal, new Callable<ResultEntity>() {
      @Override
      @Nullable
      public ResultEntity call() throws Exception {
        final Cursor _cursor = DBUtil.query(__db, _statement, false, null);
        try {
          final int _cursorIndexOfId = CursorUtil.getColumnIndexOrThrow(_cursor, "id");
          final int _cursorIndexOfCreatedAtMs = CursorUtil.getColumnIndexOrThrow(_cursor, "createdAtMs");
          final int _cursorIndexOfScore = CursorUtil.getColumnIndexOrThrow(_cursor, "score");
          final int _cursorIndexOfHeadline = CursorUtil.getColumnIndexOrThrow(_cursor, "headline");
          final int _cursorIndexOfCrop = CursorUtil.getColumnIndexOrThrow(_cursor, "crop");
          final int _cursorIndexOfDeviceSerial = CursorUtil.getColumnIndexOrThrow(_cursor, "deviceSerial");
          final int _cursorIndexOfJson = CursorUtil.getColumnIndexOrThrow(_cursor, "json");
          final ResultEntity _result;
          if (_cursor.moveToFirst()) {
            final String _tmpId;
            _tmpId = _cursor.getString(_cursorIndexOfId);
            final long _tmpCreatedAtMs;
            _tmpCreatedAtMs = _cursor.getLong(_cursorIndexOfCreatedAtMs);
            final int _tmpScore;
            _tmpScore = _cursor.getInt(_cursorIndexOfScore);
            final String _tmpHeadline;
            _tmpHeadline = _cursor.getString(_cursorIndexOfHeadline);
            final String _tmpCrop;
            _tmpCrop = _cursor.getString(_cursorIndexOfCrop);
            final String _tmpDeviceSerial;
            if (_cursor.isNull(_cursorIndexOfDeviceSerial)) {
              _tmpDeviceSerial = null;
            } else {
              _tmpDeviceSerial = _cursor.getString(_cursorIndexOfDeviceSerial);
            }
            final String _tmpJson;
            _tmpJson = _cursor.getString(_cursorIndexOfJson);
            _result = new ResultEntity(_tmpId,_tmpCreatedAtMs,_tmpScore,_tmpHeadline,_tmpCrop,_tmpDeviceSerial,_tmpJson);
          } else {
            _result = null;
          }
          return _result;
        } finally {
          _cursor.close();
          _statement.release();
        }
      }
    }, $completion);
  }

  @NonNull
  public static List<Class<?>> getRequiredConverters() {
    return Collections.emptyList();
  }
}
