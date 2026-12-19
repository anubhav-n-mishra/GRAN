//! Stage zero. rustc can build the shared core without a previous GRAN installation.
#![forbid(unsafe_code)]
#[path = "assets.gran"]
mod assets;
#[path = "cli.gran"]
mod cli;
#[path = "corecheck.gran"]
mod corecheck;
#[path = "corejs.gran"]
mod corejs;
#[path = "coreparse.gran"]
mod coreparse;
#[path = "corevm.gran"]
mod corevm;
#[path = "corex64.gran"]
mod corex64;
#[path = "fullstack.gran"]
mod fullstack;
#[path = "lower.gran"]
mod lower;
#[path = "project.gran"]
mod project;
#[path = "selfhost.gran"]
mod selfhost;
#[path = "syntax.gran"]
mod syntax;
#[path = "temp.gran"]
mod temp;
#[path = "tools.gran"]
mod tools;

fn main() {
    std::process::exit(cli::start(std::env::args().skip(1).collect()));
}
