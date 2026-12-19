import { readdirSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

// Node on Windows can open a WASI directory but report ENOSYS on fd_readdir.
// Track only successful directory opens under the CLI's single preopen.
export function directoryFallback(api, memory) {
    const root = realpathSync(".");
    const directories = new Map([[3, { path: root }]]);
    const { path_open, fd_close, fd_readdir } = api;
    api.path_open = (...args) => {
        const result = path_open(...args);
        const [parent, , pointer, length, flags, rights, , , fdPointer] = args;
        if (result || !(flags & 2) || !(rights & (1n << 14n)) || !directories.has(parent)) return result;
        const mem = memory();
        const fd = new DataView(mem).getUint32(fdPointer, true);
        const name = Buffer.from(mem, pointer, length).toString();
        directories.set(fd, { path: resolve(directories.get(parent).path, name) });
        return result;
    };
    api.fd_close = (fd) => {
        const result = fd_close(fd);
        if (!result) directories.delete(fd);
        return result;
    };
    api.fd_readdir = (fd, pointer, capacity, cookie, used) => {
        const result = fd_readdir(fd, pointer, capacity, cookie, used);
        const dir = directories.get(fd);
        if (result !== 52 || !dir) return result;
        if (cookie < 0n) return 28; // EINVAL
        if (!dir.entries || cookie === 0n) {
            try {
                const path = realpathSync(dir.path);
                const rel = relative(root, path);
                if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) return 76;
                dir.entries = readdirSync(path, { withFileTypes: true });
            } catch (err) {
                return err.code === "ENOENT" ? 44 : 29;
            }
        }
        const target = Buffer.from(memory(), pointer, capacity);
        let offset = 0;
        for (let i = Number(cookie); i < dir.entries.length && offset < capacity; i++) {
            const entry = dir.entries[i];
            const name = Buffer.from(entry.name);
            // Preview 1 dirent: next cookie, inode, UTF-8 length, kind, padding.
            const header = Buffer.alloc(24);
            header.writeBigUInt64LE(BigInt(i + 1), 0);
            header.writeUInt32LE(name.length, 16);
            header[20] = entry.isDirectory() ? 3 : entry.isFile() ? 4 : entry.isSymbolicLink() ? 7 : 0;
            offset += header.copy(target, offset);
            offset += name.copy(target, offset);
        }
        new DataView(memory()).setUint32(used, offset, true);
        return 0;
    };
}
