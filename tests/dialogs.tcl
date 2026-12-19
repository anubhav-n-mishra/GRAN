# Exercise the standard Tk 8.6 X11 dialogs without selecting a user file.
source [lindex $argv 0]
fileevent stdin readable {}
wm deiconify .
after 10000 { puts stderr "Dialog timeout"; exit 1 }
proc bgerror {msg} { puts stderr $msg; exit 1 }
foreach kind {open save} {
    after 250 { .__tk_filedialog.contents.f2.cancel invoke }
    if {[dialog "DIALOG\t$kind\tTest\t"] ne "cancel\t"} { error "Expected cancellation" }
}
after 250 { event generate .__tk__messagebox <Escape> }
if {[dialog "DIALOG\tconfirm\tTest\tDiscard?"] ne "cancel\t"} { error "Expected No" }
puts stderr "Tk open, save and confirmation dialogs passed"
exit 0
