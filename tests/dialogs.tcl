# Exercise the standard Tk 8.6 X11 dialogs without selecting a user file.
source [lindex $argv 0]
fileevent stdin readable {}
wm deiconify .
after 10000 { puts stderr "Dialog timeout during $kind"; exit 1 }
# Xvfb has no window manager to direct keyboard events to the modal window.
proc dismiss {button} {
    if {[winfo exists $button] && [winfo ismapped $button]} {
        $button invoke
    } else {
        after 25 [list dismiss $button]
    }
}
proc bgerror {msg} { puts stderr $msg; exit 1 }
foreach kind {open save} {
    after 25 { dismiss .__tk_filedialog.contents.f2.cancel }
    if {[dialog "DIALOG\t$kind\tTest\t"] ne "cancel\t"} { error "Expected cancellation" }
}
set kind confirm
after 25 { dismiss .__tk__messagebox.no }
if {[dialog "DIALOG\tconfirm\tTest\tDiscard?"] ne "cancel\t"} { error "Expected No" }
puts stderr "Tk open, save and confirmation dialogs passed"
exit 0
