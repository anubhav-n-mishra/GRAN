// Resolve SQLite's public C ABI at runtime. No headers or static archive
// are required by the bootstrap compiler or the generated executable.
#ifndef _WIN32
#include <dlfcn.h>
#endif
typedef struct sqlite3 DB;
typedef struct sqlite3_stmt Statement;
#define SQL_API(X) \
    X(int,open,(Str,DB **)) X(int,close,(DB *)) \
    X(int,busy_timeout,(DB *,int)) X(Str,errmsg,(DB *)) \
    X(int,prepare_v2,(DB *,Str,int,Statement **,Str *)) \
    X(int,bind_parameter_count,(Statement *)) X(Str,bind_parameter_name,(Statement *,int)) \
    X(int,bind_null,(Statement *,int)) \
    X(int,bind_text,(Statement *,int,Str,int,void (*)(void *))) \
    X(int,bind_int64,(Statement *,int,long long)) X(int,step,(Statement *)) \
    X(int,column_count,(Statement *)) X(Str,column_name,(Statement *,int)) \
    X(int,column_type,(Statement *,int)) X(int,column_bytes,(Statement *,int)) \
    X(const unsigned char *,column_text,(Statement *,int)) \
    X(int,finalize,(Statement *)) X(int,total_changes,(DB *))
#define DB_DECLARE(type,name,args) static type (*sql_##name) args;
SQL_API(DB_DECLARE)
#ifdef GRAN_STATIC_SQLITE
#define DB_EXTERN(type,name,args) extern type sqlite3_##name args;
SQL_API(DB_EXTERN)
static Bool dbLoad(void) {
#define DB_BIND(type,name,args) sql_##name=sqlite3_##name;
    SQL_API(DB_BIND)
    return true;
}
#else
static Bool dbLoad(void) {
    static Bool tried,loaded;
    if (tried) return loaded;
    tried=true;
#ifdef _WIN32
    HMODULE lib=LoadLibraryExW(L"winsqlite3.dll",NULL,LOAD_LIBRARY_SEARCH_SYSTEM32);
#define DB_SYMBOL(name) GetProcAddress(lib,name)
#else
#ifdef __APPLE__
    void *lib=dlopen("/usr/lib/libsqlite3.dylib",RTLD_NOW);
#else
    void *lib=dlopen("libsqlite3.so.0",RTLD_NOW);
#endif
#define DB_SYMBOL(name) dlsym(lib,name)
#endif
    if (!lib) return false;
#define DB_LOAD(type,name,args) sql_##name=(type (*) args)DB_SYMBOL("sqlite3_" #name); if (!sql_##name) return false;
    SQL_API(DB_LOAD)
    loaded=true;
    return true;
}
#endif
typedef struct { Int id; DB *db; } Connection;
static Connection databases[16];
static Int databaseId;
static void dbShutdown(void) {
    for (int i=0;i<16;i++) if (databases[i].db) sql_close(databases[i].db);
}
static void dbStatement(Table result, DB *db, Str op, Str sql, Table params) {
    Statement *stmt=NULL;
    Str tail=NULL, err=NULL;
    Bool query=rt_eq(op,"query");
    int before=sql_total_changes(db);
    if (sql_prepare_v2(db,sql,-1,&stmt,&tail)) { err=sql_errmsg(db); goto finish; }
    if (!stmt || tail[strspn(tail," \r\n\t")]) { err="expected one SQL statement"; goto finish; }
    int cols=sql_column_count(stmt);
    if ((cols>0)!=query) { err="use query for rows and exec for commands"; goto finish; }
    if (cols>256) { err="SQL result too large"; goto finish; }
    for (int i=0;i<cols;i++) {
        Str name=sql_column_name(stmt,i);
        if (!name) { err="missing column name"; goto finish; }
        for (int j=0;j<i;j++) if (rt_eq(name,sql_column_name(stmt,j))) {
            err="use distinct SQL column names"; goto finish;
        }
    }
    int count=sql_bind_parameter_count(stmt);
    if (count>256 || count!=(rt_hasKey(params,"count")?rt_number(rt_lookup(params,"count")):0)) {
        err="incorrect SQL parameter count"; goto finish;
    }
    for (int i=0;i<count;i++) {
        if (sql_bind_parameter_name(stmt,i+1)) { err="use anonymous ? placeholders"; goto finish; }
        Str key=rt_digits(i), tag=rt_lookup(params,rt_concat("type",key)), v=rt_lookup(params,key);
        int status;
        if (rt_eq(tag,"text")) status=sql_bind_text(stmt,i+1,v,-1,NULL);
        else if (rt_eq(tag,"int")) status=sql_bind_int64(stmt,i+1,rt_number(v));
        else if (rt_eq(tag,"null")) status=sql_bind_null(stmt,i+1);
        else { err="invalid SQL parameter"; goto finish; }
        if (status) { err=sql_errmsg(db); goto finish; }
    }
    int rows=0, status;
    size_t budget=4194304;
    while ((status=sql_step(stmt))==100) {
        if (rows>=10000 || (rows+1)*cols>65536) { err="SQL result too large"; goto finish; }
        Str prefix=rt_concat(rt_digits(rows),":");
        for (int i=0;i<cols;i++) {
            Str name=sql_column_name(stmt,i);
            if (!name) { err="missing column name"; goto finish; }
            Str key=rt_concat(prefix,name);
            int type=sql_column_type(stmt,i);
            if (type==4) { err="BLOB results require explicit SQL conversion"; goto finish; }
            Str v=type==5 ? "" : (Str)sql_column_text(stmt,i);
            if (!v || strlen(v)!=(size_t)sql_column_bytes(stmt,i) || !rt_validText(v)) {
                err="invalid UTF-8 or NUL in SQL result"; goto finish;
            }
            size_t used=strlen(key)+strlen(v);
            if (used>budget) { err="SQL result too large"; goto finish; }
            budget-=used;
            if (type==5) rt_put(result,rt_concat("null",key),"1");
            rt_put(result,key,rt_concat("",v));
        }
        rows++;
    }
    if (status!=101) err=sql_errmsg(db);
    else {
        rt_put(result,"rows",rt_digits(rows));
        rt_put(result,"changes",rt_digits((Int)sql_total_changes(db)-before));
    }
finish:
    if (err) rt_put(result,"error",rt_concat("",err));
    if (stmt) sql_finalize(stmt);
}
static Table rt_hostDatabase(Str op, Int id, Str sql, Table params) {
    Table r=rt_dictionary();
    if (!dbLoad()) { rt_put(r,"error","system SQLite unavailable"); return r; }
    if (rt_eq(op,"open")) {
        if (!*sql) { rt_put(r,"error","empty database path"); return r; }
        for (int i=0;i<16;i++) if (!databases[i].id) {
            DB *db=NULL;
            if (sql_open(sql,&db)) {
                rt_put(r,"error",db ? rt_concat("",sql_errmsg(db)) : "cannot open database");
                if (db) sql_close(db);
                return r;
            }
            if (!databaseId) atexit(dbShutdown);
            sql_busy_timeout(db,1000);
            databases[i]=(Connection){++databaseId,db};
            rt_put(r,"id",rt_digits(databaseId));
            return r;
        }
        rt_put(r,"error","too many open databases");
        return r;
    }
    for (int i=0;i<16;i++) if (id && id==databases[i].id) {
        DB *db=databases[i].db;
        if (rt_eq(op,"close")) {
            if (sql_close(db)) rt_put(r,"error","cannot close database");
            else databases[i]=(Connection){0};
        } else dbStatement(r,db,op,sql,params);
        return r;
    }
    rt_put(r,"error","closed database");
    return r;
}
