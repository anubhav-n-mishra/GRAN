function mount(view, update) {
    const root = document.createElement("main");
    document.body.append(root);
    const storageKey = "gran.ui.v1:" + location.pathname;
    let state = new Map(), snapshot = null, memoryOnly = false;
    const notice = document.createElement("p");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    root.before(notice);
    function warn(text) {
        notice.textContent = text;
        notice.hidden = !text;
    }
    function unsaved() {
        memoryOnly = true;
        warn("Changes are only in this tab. Browser storage is unavailable. Copy your work before closing.");
    }
    // On a served origin the authoritative snapshot lives in IndexedDB.
    // One readwrite transaction serializes the entire read/modify/write
    // across tabs. A Web Lock cannot make localStorage caches coherent.
    const served = location.protocol === "https:" || location.protocol === "http:";
    let db, channel;
    function adopt(raw) {
        if (raw === snapshot) return false;
        const pairs = JSON.parse(raw ?? "[]");
        if (!Array.isArray(pairs) || !pairs.every(pair =>
            Array.isArray(pair) && pair.length === 2 &&
            typeof pair[0] === "string" && typeof pair[1] === "string")) {
            throw Error("invalid saved state");
        }
        state = new Map(pairs);
        snapshot = raw;
        return true;
    }
    function changed(raw) {
        if (!memoryOnly && raw !== snapshot) warn("Another tab changed this page. Refresh to see the latest changes.");
    }
    if (!served) window.addEventListener("storage", event => {
        if (event.key === storageKey || event.key === null) changed(event.newValue);
    });

    let parents, rendering = false, focusId;
    function element(tag, label) {
        if (!rendering) throw Error("UI elements belong in the view");
        const node = document.createElement(tag);
        if (label !== undefined) node.textContent = label;
        parents.at(-1).append(node);
        return node;
    }
    function control(node, action) {
        node.dataset.action = action;
        node.dataset.focus = String(focusId++);
        return node;
    }
    function route(path) {
        if (!/^\/[a-zA-Z0-9_/-]*$/.test(path)) throw Error("invalid route");
        return "#" + path;
    }
    function write(key, value) {
        if (rendering) throw Error("state changes belong in update");
        state.set(key, String(value));
    }
    const integer = (key, initial) => {
        const value = state.get(key);
        if (!/^-?\d{1,19}$/.test(value)) return initial;
        const n = BigInt(value);
        return BigInt.asIntN(64, n) === n ? n : initial;
    };
    function parseInt64(text) {
        if (!/^(0|-?[1-9]\d{0,18})$/.test(text)) throw Error("expected an integer");
        return checked(BigInt(text), "Int");
    }
    function decode(schema, text) {
        try {
            const data = JSON.parse(text);
            if (!data || Array.isArray(data) || typeof data !== "object" ||
                Object.keys(data).length !== schema.length) throw Error();
            const fields = schema.map(([name, type]) => {
                if (!Object.hasOwn(data, name)) throw Error();
                const value = data[name];
                if (typeof value !== (type === "Bool" ? "boolean" : "string")) throw Error();
                return type === "Int" ? parseInt64(value) : value;
            });
            return [true, fields];
        } catch { return [false, "Invalid response fields"]; }
    }
    let queue;
    const pending = new Map();
    function request(path, action, body) {
        if (rendering || !queue) throw Error("requests belong in update");
        if (!/^\/(?!\/)[a-zA-Z0-9_/?=&.%-]*$/.test(path)) throw Error("expected a local API path");
        queue.push({path, action, body});
    }
    async function send({path, action, body}) {
        pending.get(action)?.abort();
        const controller = new AbortController();
        pending.set(action, controller);
        const timer = setTimeout(() => controller.abort(), 15000);
        let result, event = action;
        try {
            const response = await fetch(path, {
                method: body === undefined ? "GET" : "POST", body,
                headers: body === undefined ? {} : {"Content-Type":"application/json"},
                mode: "same-origin", redirect: "error", signal: controller.signal
            });
            if (!response.ok) throw Error("HTTP " + response.status);
            if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
                throw Error("Expected JSON");
            result = await response.text();
        } catch (error) {
            event += ":error";
            result = error.message;
        } finally { clearTimeout(timer); }
        if (pending.get(action) !== controller) return;
        pending.delete(action);
        dispatch(event, result);
    }
    ui = {
        int(text) {
            try { return [true, parseInt64(text)]; }
            catch { return [false, "Enter a whole number"]; }
        },
        fetch: request,
        post(schema, record, path, action) {
            const data = Object.create(null);
            schema.forEach(([key, type], i) => {
                data[key] = type === "Int" ? String(record[i]) : record[i];
            });
            request(path, action, JSON.stringify(data));
        },
        decode: (schema, _, text) => decode(schema, text),
        get: (key, initial) => state.get(key) ?? initial,
        number: integer,
        set: write,
        put: write,
        str: String,
        join(a, b) {
            if ((words -= a.length + b.length) < 0) throw Error("string budget exhausted");
            return a + b;
        },
        trim: value => value.trim(),
        path: () => location.hash.slice(1) || "/",
        navigate(path) {
            if (rendering) throw Error("navigate inside update");
            location.hash = route(path);
        },
        title(value) { document.title = value; },
        group(name) {
            const node = element("div");
            node.className = name;
            parents.push(node);
        },
        end() {
            if (!rendering || parents.length < 2) throw Error("unmatched ui::end");
            parents.pop();
        },
        heading(value) { element("h1", value); },
        text(value) { element("span", value); },
        link(label, path) {
            const node = element("a", label);
            node.href = route(path);
            if (ui.path() === path) node.setAttribute("aria-current", "page");
        },
        button(label, action) {
            control(element("button", label), action).type = "button";
        },
        check(label, action, active) {
            const node = element("label");
            const box = control(document.createElement("input"), action);
            box.type = "checkbox";
            box.checked = active;
            node.append(box, document.createTextNode(label));
        },
        form(prompt, submit, action) {
            const form = control(element("form"), action);
            const field = document.createElement("input");
            field.placeholder = prompt;
            field.setAttribute("aria-label", prompt);
            field.required = true;
            field.maxLength = 160;
            const button = document.createElement("button");
            button.textContent = submit;
            form.append(field, button);
        }
    };
    function render() {
        const drafts = new Map([...root.querySelectorAll("form")].map(f => [f.dataset.action, f.elements[0].value]));
        const focus = document.activeElement || document.body;
        const target = focus.form || focus;
        const fragment = document.createDocumentFragment();
        parents = [fragment];
        focusId = 0;
        rendering = true;
        reset();
        try {
            view();
            if (parents.length !== 1) throw Error("missing ui::end");
        } finally { rendering = false; }
        root.replaceChildren(fragment);
        for (const form of root.querySelectorAll("form")) form.elements[0].value = drafts.get(form.dataset.action) || "";
        if (target.dataset.focus) {
            const next = root.querySelector('[data-focus="' + target.dataset.focus + '"]');
            if (next?.dataset.action === target.dataset.action) (next.elements?.[0] || next).focus({preventScroll:true});
        }
    }
    function apply({action,value,submitted}, stale) {
        if (!memoryOnly) warn("");
        if (stale && !submitted) {
            render();
            warn("Another tab made changes. Review the updated page and try again.");
            return null;
        }
        reset();
        const requests = queue = [];
        const previous = state;
        state = new Map(previous);
        try {
            update(action,value);
            return requests;
        } catch (error) {
            state = previous;
            render();
            throw error;
        } finally { queue = undefined; }
    }
    function present(requests) {
        render();
        for (const request of requests) send(request);
    }
    function local(event) {
        let stale=false;
        if (!memoryOnly) {
            try { stale=adopt(localStorage.getItem(storageKey)); }
            catch { unsaved(); }
        }
        const requests=apply(event,stale);
        if (!requests) return;
        if (!memoryOnly) {
            try {
                const next=JSON.stringify([...state]);
                localStorage.setItem(storageKey,next);
                snapshot=next;
            } catch { unsaved(); }
        }
        present(requests);
    }
    function transact(event) {
        return new Promise((resolve,reject)=>{
            let tx, requests, next, failure;
            const fallback=()=>{
                unsaved();
                try {
                    // A failed put must not run the user's update twice.
                    if (requests) present(requests);
                    else if (event) local(event);
                    else render();
                    resolve();
                } catch (err) { reject(err); }
            };
            try { tx=db.transaction("pages","readwrite"); }
            catch { fallback(); return; }
            tx.onabort=()=>failure ? reject(failure) : fallback();
            tx.oncomplete=()=>{
                try {
                    if (next!==undefined) {
                        snapshot=next;
                        channel?.postMessage(next);
                    }
                    if (requests) present(requests);
                    else if (!event) render();
                    resolve();
                } catch (err) { reject(err); }
            };
            const store=tx.objectStore("pages");
            const get=store.get(storageKey);
            get.onsuccess=()=>{
                let stale;
                try {
                    // Import the old v1 array once. Leave malformed data intact.
                    const raw=get.result===undefined ? localStorage.getItem(storageKey) : get.result;
                    stale=adopt(raw);
                    if (!event && get.result===undefined) store.put(raw,storageKey);
                } catch { tx.abort(); return; }
                if (!event) return;
                try { requests=apply(event,stale); }
                catch (err) { failure=err; tx.abort(); return; }
                if (!requests) return;
                try {
                    next=JSON.stringify([...state]);
                    store.put(next,storageKey);
                } catch { tx.abort(); }
            };
        });
    }
    let tail=Promise.resolve();
    function dispatch(action,value,submitted=false) {
        const event={action,value,submitted};
        if (!served) return local(event);
        const result=tail.then(()=>memoryOnly ? local(event) : transact(event));
        tail=result.catch(()=>{});
        return result;
    }
    function start() {
        if (!served) {
            try { adopt(localStorage.getItem(storageKey)); } catch { unsaved(); }
            render();
            return;
        }
        const offline=()=>{ unsaved(); render(); };
        let open;
        try { open=indexedDB.open("gran.ui.v2",1); }
        catch { offline(); return; }
        open.onupgradeneeded=()=>open.result.createObjectStore("pages");
        open.onerror=offline;
        open.onblocked=offline;
        open.onsuccess=()=>{
            db=open.result;
            if (memoryOnly) { db.close(); return; }
            db.onversionchange=()=>{ db.close(); unsaved(); };
            try {
                channel=new BroadcastChannel(storageKey);
                channel.onmessage=event=>changed(event.data);
            } catch { /* Notifications are optional. */ }
            tail=transact(null);
        };
    }
    root.addEventListener("click", event => {
        const button = event.target.closest("button[data-action]");
        if (button) dispatch(button.dataset.action, "");
    });
    root.addEventListener("change", event => {
        const box = event.target;
        if (box.type === "checkbox") dispatch(box.dataset.action, String(box.checked));
    });
    root.addEventListener("submit", event => {
        event.preventDefault();
        const form = event.target;
        const input = form.elements[0];
        const value = input.value.trim();
        if (!value) return;
        input.value = "";
        input.focus();
        dispatch(form.dataset.action, value, true);
    });
    window.addEventListener("hashchange", () => tail.then(render));
    start();
}
