#!/usr/bin/env wish
source [lindex $argv 0]
wm attributes . -alpha 0
after 15000 { puts stderr "Notebook did not respond"; exit 1 }
proc bgerror {msg} { puts stderr $msg; exit 1 }
set phase 0
set raw [binary decode hex 436166c3a9092530390a5b6578697420395d2024647261667420f09f99820a]
set sample [encoding convertfrom utf-8 $raw]
set path [file join $::env(GRAN_TEST_DIR) "my note %.txt"]
set choice $path
set answer no
proc tk_getSaveFile {args} { return $::choice }
proc tk_getOpenFile {args} { return $::choice }
proc tk_messageBox {args} { return $::answer }
proc expect {status text} {
    if {![string match $status $::values(4)] || [.panel.c0 get 1.0 end-1c] ne $text} {
        error "Phase $::phase got $::values(4) with unexpected status or text"
    }
}
proc check {} {
    global phase sample path choice answer
    if {[winfo exists .panel.c2] && [.panel.c2 cget -state] eq "normal"} {
        switch $phase {
            0 {
                .panel.c0 insert end $sample
                set choice ""
                .panel.c2 invoke
            }
            1 {
                expect "Save cancelled" $sample
                set choice $path
                .panel.c2 invoke
            }
            2 {
                expect Saved $sample
                set ch [open $path rb]
                if {[read $ch] ne $::raw} { error "Saved bytes changed" }
                close $ch
                if {[.panel.c0 edit modified]} { error "Editor still dirty after save" }
                .panel.c0 insert end "extra"
                closeWindow
                .panel.c3 invoke
            }
            3 {
                expect Saved "${sample}extra"
                set answer yes
                .panel.c3 invoke
            }
            4 {
                expect Cleared ""
                .panel.c1 invoke
            }
            5 {
                expect Opened $sample
                set choice ""
                .panel.c1 invoke
            }
            6 {
                expect "Open cancelled" $sample
                set choice "$path.missing"
                .panel.c1 invoke
            }
            7 {
                expect "File error:*" $sample
                set choice [file dirname $path]
                .panel.c2 invoke
            }
            8 {
                expect "File error:*" $sample
                set choice "$path.invalid"
                set ch [open $choice wb]
                puts -nonewline $ch [binary decode hex ff]
                close $ch
                .panel.c1 invoke
            }
            9 {
                expect "File error:*" $sample
                if {![catch {saveDocument $path [string repeat x 1048577]}]} { error "Oversize save accepted" }
                if {[readDocument $path] ne $sample} { error "Failed save damaged original" }
                puts stderr "Notebook editor, file round trip, cancellation, confirmation and errors passed"
                exit 0
            }
        }
        incr phase
    }
    after 20 check
}
after 20 check
