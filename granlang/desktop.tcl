# No input from GRAN is evaluated as Tcl. Frames have a fixed set of control types.
package require Tk
wm withdraw .
wm minsize . 420 220
. configure -background #f3f5f2
frame .panel -bg #f3f5f2 -padx 28 -pady 24
pack .panel -fill both -expand 1
label .panel.title -bg #f3f5f2 -fg #123c34 -font {TkDefaultFont 19 bold}
pack .panel.title -anchor w -pady {0 16}
set layout {}
set fields {}
set buttons {}
proc encode {v} { return [string map [list % %25 "\t" %09 "\n" %0A "\r" %0D] $v] }
proc decode {v} { return [string map [list %0D "\r" %0A "\n" %09 "\t" %25 %] $v] }
proc submit {key} {
    global fields buttons values
    set output [list [encode $key]]
    foreach i $fields { lappend output [encode $values($i)] }
    foreach w $buttons { $w configure -state disabled }
    puts stdout [join $output "\t"]
    flush stdout
}
proc render {line} {
    global layout fields buttons values
    set parts [lmap p [split $line "\t"] { decode $p }]
    if {[llength $parts] < 2 || [lindex $parts 0] ne "GRAN1" || ([llength $parts]-2)%4} {
        error "invalid GRAN desktop frame"
    }
    wm title . [lindex $parts 1]
    .panel.title configure -text [lindex $parts 1]
    set next {}
    set i 0
    foreach {kind id caption value} [lrange $parts 2 end] {
        set values($i) $value
        lappend next [list $kind $id $caption]
        set w .panel.c$i
        if {![llength $layout]} {
            switch -- $kind {
                input {
                    label .panel.l$i -text $caption -bg #f3f5f2 -fg #26443d
                    pack .panel.l$i -anchor w
                    ttk::entry $w -textvariable values($i)
                    if {![llength $fields]} { focus $w }
                    lappend fields $i
                }
                check {
                    ttk::checkbutton $w -text $caption -variable values($i) -onvalue true -offvalue false
                    lappend fields $i
                }
                button {
                    ttk::button $w -text $caption -command [list submit $id]
                    lappend buttons $w
                }
                label {
                    label $w -textvariable values($i) -anchor w -justify left -wraplength 400 \
                        -background #e0ede5 -foreground #114335 -padx 12 -pady 12
                }
                default { error "unsupported widget" }
            }
            pack $w -fill x -pady {4 10} -ipady 4
        }
        incr i
    }
    if {[llength $layout] && $layout ne $next} { error "widget layout changed during execution" }
    set layout $next
    foreach w $buttons { $w configure -state normal }
    wm deiconify .
}
proc receive {} {
    if {[gets stdin line] < 0} {
        if {[eof stdin]} { exit 0 }
    } elseif {[catch {render $line} msg]} {
        puts stderr $msg
        exit 1
    }
}
fconfigure stdin -encoding utf-8 -translation lf -blocking 0
fconfigure stdout -encoding utf-8 -translation lf
fileevent stdin readable receive
