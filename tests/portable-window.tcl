#!/usr/bin/env wish
source [lindex $argv 0]
wm attributes . -alpha 0
after 10000 {puts stderr "missing desktop response"; exit 1}
set clicked 0
proc checkNote {} {
    global clicked values
    if {[winfo exists .panel.c2] && [.panel.c2 cget -state] eq "normal"} {
        if {$clicked} {
            if {$values(3) ne "Completed café %09"} { puts stderr $values(3); exit 1 }
            puts stderr "Native GRAN Notes passed"
            exit 0
        }
        .panel.c0 delete 0 end
        .panel.c0 insert 0 "café %09"
        .panel.c1 invoke
        .panel.c2 invoke
        set clicked 1
    }
    after 25 checkNote
}
after 25 checkNote
