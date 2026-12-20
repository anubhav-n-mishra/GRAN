const dbSlots = new Map();
let dbId = 0n;
function rt_hostDatabase(op,id,sql,params) {
    const r=rt_dictionary();
    try {
        if (op==="open") {
            if (!sql || dbSlots.size>=16) throw Error("invalid database path or too many open databases");
            const {DatabaseSync}=require("node:sqlite");
            const db=new DatabaseSync(sql,{enableForeignKeyConstraints:false});
            db.exec("PRAGMA busy_timeout=1000");
            dbSlots.set(++dbId,db);
            rt_put(r,"id",String(dbId));
            return r;
        }
        const db=dbSlots.get(id);
        if (!db) throw Error("closed database");
        if (op==="close") { db.close(); dbSlots.delete(id); return r; }
        const stmt=db.prepare(sql);
        if (sql.slice(stmt.sourceSQL.length).trim()) throw Error("expected one SQL statement");
        const cols=stmt.columns();
        if ((cols.length>0)!==(op==="query")) throw Error("use query for rows and exec for commands");
        if (cols.length>256) throw Error("SQL result too large");
        if (new Set(cols.map(c=>c.name)).size!==cols.length) throw Error("use distinct SQL column names");
        stmt.setReadBigInts(true);
        const count=Number(rt_lookup(params,"count"));
        if (!Number.isInteger(count) || count<0 || count>256) throw Error("invalid parameter count");
        const args=[];
        for (let i=0;i<count;i++) {
            const tag=rt_lookup(params,"type"+i), value=rt_lookup(params,String(i));
            if (tag==="null") args.push(null);
            else if (tag==="text") args.push(value);
            else if (tag==="int") args.push(BigInt(value));
            else throw Error("invalid SQL parameter");
        }
        // SQLite treats omitted parameters as NULL. Check arity before stepping.
        const tokens=stmt.sourceSQL.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|\[[^\]]*\]|\x60(?:\x60\x60|[^\x60])*\x60|--[^\n]*|\/\*[\s\S]*?\*\/|\?\d*|[:@$]\w+/g) || [];
        const binds=tokens.filter(t=>/^[?:@$]/.test(t));
        if (binds.length!==count || binds.some(t=>t!=="?")) throw Error("expected one argument per ? placeholder");
        if (op==="exec") {
            const total=db.prepare("SELECT total_changes() AS n");
            const before=total.get().n;
            stmt.run(...args);
            rt_put(r,"changes",String(total.get().n-before));
        } else {
            let rows=0, budget=4194304;
            for (const row of stmt.iterate(...args)) {
                if (rows>=10000 || (rows+1)*cols.length>65536) throw Error("SQL result too large");
                for (const [name,v] of Object.entries(row)) {
                    if (v instanceof Uint8Array) throw Error("BLOB results require explicit SQL conversion");
                    const key=rows+":"+name, text=v===null?"":String(v);
                    if (text.includes("\0")) throw Error("NUL in SQL result");
                    if ((budget-=Buffer.byteLength(key)+Buffer.byteLength(text))<0) throw Error("SQL result too large");
                    if (v===null) rt_put(r,"null"+key,"1");
                    rt_put(r,key,text);
                }
                rows++;
            }
            rt_put(r,"rows",String(rows));
        }
    } catch(e) { rt_put(r,"error",e.message); }
    return r;
}
