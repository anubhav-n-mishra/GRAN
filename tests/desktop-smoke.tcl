#!/usr/bin/env wish
source [lindex $argv 0]
wm attributes . -alpha 0
after 10000 { puts stderr "Missing GUI response"; exit 1 }
set phase 0
proc check {} {
    global phase values
    if {[winfo exists .panel.c2] && [.panel.c2 cget -state] eq "normal"} {
        switch $phase {
            0 {
                .panel.c0 delete 0 end
                .panel.c0 insert 0 "Lake, lake, TEA, %09, café"
                .panel.c2 invoke
            }
            1 {
                if {$values(3) ne "lake · tea · %09 · café"} { puts stderr "First result: $values(3)"; exit 1 }
                .panel.c1 invoke
                .panel.c2 invoke
            }
            2 {
                if {$values(3) ne "Lake · lake · TEA · %09 · café"} { puts stderr "Second result: $values(3)"; exit 1 }
                puts stderr "Tk controls and both callbacks passed"
                exit 0
            }
        }
        incr phase
    }
    after 20 check
}
after 20 check
