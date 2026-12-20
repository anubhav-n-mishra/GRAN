// Handles are never raw descriptors. A closed ID cannot access a reused slot.
typedef struct { Int id; FILE *f; Bool input; } GranStream;
static GranStream streams[64];
static Int streamId;
static GranStream *streamSlot(Int id) {
    for (int i=0;i<64;i++) if (streams[i].id==id) return &streams[i];
    return NULL;
}
static Table rt_hostStream(Str mode, Int id, Str value) {
    Table r = rt_dictionary();
    GranStream *s = streamSlot(id);
    if (!id) {
        Str flags = rt_eq(mode,"r")?"rb":rt_eq(mode,"w")?"wb":rt_eq(mode,"a")?"ab":NULL;
        if (!flags || !s || !(s->f=rt_open(value,flags))) rt_put(r,"error","cannot open stream");
        else {
            s->input = flags[0]=='r';
            s->id = ++streamId;
            rt_put(r,"id",rt_digits(s->id));
        }
    } else if (!s) rt_put(r,"error","closed stream");
    else if (rt_eq(mode,"close")) {
        if (fclose(s->f)) rt_put(r,"error","stream close failed");
        *s = (GranStream){0};
    } else if (s->input && rt_eq(mode,"line")) {
        char buf[65537];
        size_t n=0;
        while (n<65536) {
            int c=fgetc(s->f);
            if (c==EOF) break;
            if (!c) { rt_put(r,"error","NUL in line"); return r; }
            buf[n++]=(char)c;
            if (c=='\n') break;
        }
        buf[n]=0;
        Bool tooLong=false;
        if (n==65536 && buf[n-1]!='\n') {
            int next=fgetc(s->f);
            if (next!=EOF) { ungetc(next,s->f); tooLong=true; }
        }
        if (ferror(s->f) || tooLong || !rt_validText(buf))
            rt_put(r,"error","invalid or oversized line");
        else rt_put(r,"line",rt_concat("",buf));
    } else if (!s->input && rt_eq(mode,"text")) {
        if (fputs(value,s->f)==EOF) rt_put(r,"error","stream write failed");
    } else if (!s->input && rt_eq(mode,"flush")) {
        if (fflush(s->f)) rt_put(r,"error","stream flush failed");
    } else rt_put(r,"error","wrong stream mode");
    return r;
}
static Ints rt_hostChunk(Table r, Int id, Int n) {
    GranStream *s = streamSlot(id);
    if (!s || !s->input || n<1 || n>65536) {
        rt_put(r,"error","expected readable stream and 1..65536 bytes");
        return (Ints){0};
    }
    unsigned char data[65536];
    size_t used=fread(data,1,(size_t)n,s->f);
    if (ferror(s->f)) rt_put(r,"error","stream read failed");
    if (!used) return (Ints){0};
    Buffer *b=rt_buffer(used);
    for (size_t i=0;i<used;i++) b->data[i]=data[i];
    b->used=used;
    return (Ints){b,(Int)used};
}
static Str rt_hostSend(Int id, Ints data) {
    GranStream *s=streamSlot(id);
    if (!id || !s || s->input || data.size>65536) return "expected writable stream and at most 65536 bytes";
    unsigned char buf[65536];
    for (Int i=0;i<data.size;i++) {
        Int v=data.buf->data[i];
        if (v<0 || v>255) return "byte outside 0..255";
        buf[i]=(unsigned char)v;
    }
    return fwrite(buf,1,(size_t)data.size,s->f)==(size_t)data.size ? "" : "stream write failed";
}
