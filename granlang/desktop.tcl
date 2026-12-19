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
proc closeWindow {} {
    foreach i $::fields {
        if {[lindex $::layout $i 0] eq "editor" && [.panel.c$i edit modified]} {
            if {[tk_messageBox -parent . -type yesno -default no -title "Close" \
                    -message "Discard unsaved changes?"] ne "yes"} { return }
            break
        }
    }
    destroy .
}
wm protocol . WM_DELETE_WINDOW closeWindow
proc submit {key} {
    global fields buttons values
    set output [list [encode $key]]
    foreach i $fields {
        if {[lindex $::layout $i 0] eq "editor"} { set values($i) [.panel.c$i get 1.0 end-1c] }
        lappend output [encode $values($i)]
    }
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
                editor {
                    label .panel.l$i -text $caption -bg #f3f5f2 -fg #26443d
                    pack .panel.l$i -anchor w
                    text $w -wrap word -undo 1 -font TkFixedFont -width 60 -height 12 \
                        -padx 12 -pady 10 -borderwidth 1 -background white -foreground #18312d
                    bind $w <Control-a> {%W tag add sel 1.0 end-1c; break}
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
            if {$kind eq "editor"} {
                pack $w -fill both -expand 1 -pady {4 10}
            } else {
                pack $w -fill x -pady {4 10} -ipady 4
            }
        }
        if {$kind eq "editor" && [$w get 1.0 end-1c] ne $value} {
            $w delete 1.0 end
            $w insert 1.0 $value
            $w edit reset
            $w edit modified 0
            $w mark set insert 1.0
            $w see 1.0
        }
        incr i
    }
    if {[llength $layout] && $layout ne $next} { error "widget layout changed during execution" }
    set layout $next
    foreach w $buttons { $w configure -state normal }
    wm deiconify .
}
proc readDocument {path} {
    if {![file isfile $path]} { error "Select a regular file" }
    set ch [open $path rb]
    try { set bytes [read $ch 1048577] } finally { close $ch }
    if {[string length $bytes] > 1048576} { error "File exceeds 1 MiB" }
    set text [encoding convertfrom utf-8 $bytes]
    if {[encoding convertto utf-8 $text] ne $bytes || [string first "\0" $text] >= 0} {
        error "Expected UTF-8 text without NUL characters"
    }
    return $text
}
proc saveDocument {path text} {
    set bytes [encoding convertto utf-8 $text]
    if {[string length $bytes] > 1048576} { error "File exceeds 1 MiB" }
    if {[string first "\0" $text] >= 0} { error "Text contains NUL characters" }
    if {[file isdirectory $path]} { error "Select a file" }
    set ch [file tempfile tmp [file join [file dirname $path] gran-XXXXXX.tmp]]
    try {
        try {
            fconfigure $ch -translation binary
            puts -nonewline $ch $bytes
        } finally { close $ch }
        file rename -force -- $tmp $path
    } finally {
        if {[file exists $tmp]} { file delete -- $tmp }
    }
}
proc dialog {line} {
    lassign [split $line "\t"] tag kind title data
    set title [decode $title]
    set data [decode $data]
    set reply "cancel\t"
    switch -- $kind {
        open {
            set path [tk_getOpenFile -parent . -title $title]
            if {$path ne ""} { set reply "ok\t[encode [readDocument $path]]" }
        }
        save {
            set path [tk_getSaveFile -parent . -title $title -defaultextension .txt -confirmoverwrite 1]
            if {$path ne ""} {
                saveDocument $path $data
                foreach i $::fields {
                    if {[lindex $::layout $i 0] eq "editor" && [.panel.c$i get 1.0 end-1c] eq $data} {
                        .panel.c$i edit modified 0
                    }
                }
                set reply "ok\t"
            }
        }
        confirm {
            if {[tk_messageBox -parent . -type yesno -default no -title $title -message $data] eq "yes"} {
                set reply "ok\t"
            }
        }
        default { error "Unknown dialog" }
    }
    return $reply
}
proc receive {} {
    if {[gets stdin line] < 0} {
        if {[eof stdin]} { exit 0 }
    } elseif {[string first "DIALOG\t" $line] == 0} {
        fileevent stdin readable {}
        if {[catch {dialog $line} reply]} { set reply "error\t[encode $reply]" }
        puts stdout $reply
        flush stdout
        fileevent stdin readable receive
    } elseif {[catch {render $line} msg]} {
        puts stderr $msg
        exit 1
    }
}
fconfigure stdin -encoding utf-8 -translation lf -blocking 0
fconfigure stdout -encoding utf-8 -translation lf
fileevent stdin readable receive
