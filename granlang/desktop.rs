use super::{AppResult, Text, io};
use io::{BufRead, Write};

struct Control {
    kind: &'static str,
    id: Text,
    caption: Text,
    value: Text,
}

pub struct Window {
    title: Text,
    controls: Vec<Control>,
    channel: Option<(Box<dyn BufRead>, Box<dyn Write>)>,
}

// One tab-separated line per frame or event. Never interpret widget values as commands.
fn encode(s: &str) -> Text {
    s.replace('%', "%25")
        .replace('\t', "%09")
        .replace('\n', "%0A")
        .replace('\r', "%0D")
}

fn decode(s: &str) -> Text {
    s.replace("%0D", "\r")
        .replace("%0A", "\n")
        .replace("%09", "\t")
        .replace("%25", "%")
}

impl Window {
    pub fn new(title: &str) -> Self {
        Self {
            title: title.into(),
            controls: Vec::new(),
            channel: None,
        }
    }

    fn push(mut self, kind: &'static str, id: &str, caption: &str, value: &str) -> Self {
        assert!(
            !id.is_empty() && !self.controls.iter().any(|c| c.id == id),
            "invalid widget ID: {id}"
        );
        self.controls.push(Control {
            kind,
            id: id.into(),
            caption: caption.into(),
            value: value.into(),
        });
        self
    }

    pub fn input(self, id: &str, caption: &str, initial: &str) -> Self {
        self.push("input", id, caption, initial)
    }

    pub fn editor(self, id: &str, caption: &str, initial: &str) -> Self {
        self.push("editor", id, caption, initial)
    }

    fn dialog(&mut self, kind: &str, title: &str, value: &str) -> AppResult<Option<Text>> {
        let (input, output) = self
            .channel
            .as_mut()
            .ok_or("dialogs require a running window")?;
        writeln!(
            output,
            "DIALOG\t{kind}\t{}\t{}",
            encode(title),
            encode(value)
        )?;
        output.flush()?;
        let mut reply = Text::new();
        input.read_line(&mut reply)?;
        match reply.trim_end_matches(['\r', '\n']).split_once('\t') {
            Some(("ok", data)) => Ok(Some(decode(data))),
            Some(("cancel", "")) => Ok(None),
            Some(("error", msg)) => Err(decode(msg).into()),
            _ => Err("invalid desktop dialog reply".into()),
        }
    }

    /// Read a user-selected UTF-8 document. Cancellation returns None.
    pub fn open_text(&mut self, title: &str) -> AppResult<Option<Text>> {
        self.dialog("open", title, "")
    }

    /// Save to a user-selected path. Cancellation returns false.
    pub fn save_text(&mut self, title: &str, text: &str) -> AppResult<bool> {
        Ok(self.dialog("save", title, text)?.is_some())
    }

    pub fn confirm(&mut self, message: &str) -> AppResult<bool> {
        Ok(self.dialog("confirm", "Confirm", message)?.is_some())
    }

    pub fn checkbox(self, id: &str, caption: &str, checked: bool) -> Self {
        self.push("check", id, caption, if checked { "true" } else { "false" })
    }

    pub fn button(self, id: &str, caption: &str) -> Self {
        self.push("button", id, caption, "")
    }

    pub fn label(self, id: &str, value: &str) -> Self {
        self.push("label", id, "", value)
    }

    pub fn get(&self, id: &str) -> &str {
        &self
            .controls
            .iter()
            .find(|c| c.id == id)
            .unwrap_or_else(|| panic!("unknown widget: {id}"))
            .value
    }

    pub fn set(&mut self, id: &str, value: impl ToString) {
        self.controls
            .iter_mut()
            .find(|c| c.id == id)
            .unwrap_or_else(|| panic!("unknown widget: {id}"))
            .value = value.to_string();
    }

    fn interact(
        &mut self,
        input: impl BufRead + 'static,
        output: impl Write + 'static,
        mut handle: impl FnMut(&str, &mut Window),
    ) -> AppResult {
        self.channel = Some((Box::new(input), Box::new(output)));
        loop {
            let (input, output) = self.channel.as_mut().unwrap();
            write!(output, "GRAN1\t{}", encode(&self.title))?;
            for c in &self.controls {
                write!(
                    output,
                    "\t{}\t{}\t{}\t{}",
                    c.kind,
                    encode(&c.id),
                    encode(&c.caption),
                    encode(&c.value)
                )?;
            }
            writeln!(output)?;
            output.flush()?;
            let mut line = Text::new();
            if input.read_line(&mut line)? == 0 {
                return Ok(());
            }
            let mut fields = line.trim_end_matches(['\r', '\n']).split('\t').map(decode);
            let event = fields.next().ok_or("missing event")?;
            if !self
                .controls
                .iter()
                .any(|c| c.kind == "button" && c.id == event)
            {
                return Err("unknown button".into());
            }
            for c in &mut self.controls {
                if matches!(c.kind, "input" | "check" | "editor") {
                    c.value = fields.next().ok_or("missing widget value")?;
                }
            }
            if fields.next().is_some() {
                return Err("unexpected widget value".into());
            }
            handle(&event, self);
        }
    }

    pub fn run(mut self, handle: impl FnMut(&str, &mut Window)) -> AppResult {
        #[cfg(target_os = "wasi")]
        self.interact(io::stdin().lock(), io::stdout().lock(), handle)?;
        #[cfg(not(target_os = "wasi"))]
        {
            use std::process::{Command, Stdio};
            let scratch = Scratch::create()?;
            let script = scratch.0.join("desktop.tcl");
            std::fs::write(&script, HOST)?;
            let wish = std::env::var_os("GRAN_WISH").unwrap_or_else(|| "wish".into());
            let mut host = Command::new(wish)
                .arg(script)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()?;
            let result = self.interact(
                io::BufReader::new(host.stdout.take().unwrap()),
                host.stdin.take().unwrap(),
                handle,
            );
            // Close the pipes before waiting for the host to exit on EOF.
            self.channel.take();
            let status = host.wait()?;
            result?;
            if !status.success() {
                return Err("desktop host failed".into());
            }
        }
        Ok(())
    }
}
