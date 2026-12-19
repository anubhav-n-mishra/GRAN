function mount(view, update) {
    const root = document.createElement("main");
    document.body.append(root);
    const storageKey = "gran.ui.v1:" + location.pathname;
    let state = new Map();
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
        if (Array.isArray(saved)) {
            for (const pair of saved) {
                if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string") {
                    state.set(pair[0], pair[1]);
                }
            }
        }
    } catch { /* Storage may be disabled for file URLs. */ }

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
    ui = {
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
    function dispatch(action, value) {
        reset();
        const previous = state;
        state = new Map(previous);
        try {
            update(action, value);
            render();
        } catch (error) {
            state = previous;
            render();
            throw error;
        }
        try { localStorage.setItem(storageKey, JSON.stringify([...state])); }
        catch { /* Keep in-memory state when storage is unavailable. */ }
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
        dispatch(form.dataset.action, value);
    });
    window.addEventListener("hashchange", render);
    render();
}
