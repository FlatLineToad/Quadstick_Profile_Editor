//! The functions of a profile row that the controller executes, with their parameters and ranges (`FUNCS` in `firmware/core/qs_run.c`).

/// A row's function with its parameters already validated.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Function {
    Normal,
    Toggle,
    Pulse(u32, u32),
    Repeat(u32, u32),
    ForceOff(u32),
    DelayOn(u32, u32),
    Tap(u32, u32),
    DelayOff(u32),
    DelayedLatch(u32),
    GreaterThan(u32, u32),
    LessThan(u32),
    Duty(u32),
}

/// Name, parameters, defaults for both, maximum of the first, minimum and maximum of the second (`FUNCS` in `qs_run.c`).
/// The minimum of the first is always 1.
struct Def {
    name: &'static str,
    np: usize,
    d: [u32; 2],
    hi1: u32,
    lo2: u32,
    hi2: u32,
}

const DEFS: [Def; 10] = [
    Def {
        name: "pulse",
        np: 2,
        d: [100, 1],
        hi1: 16383,
        lo2: 1,
        hi2: 16383,
    },
    Def {
        name: "repeat",
        np: 2,
        d: [10, 0],
        hi1: 1000,
        lo2: 0,
        hi2: 16383,
    },
    Def {
        name: "force_off",
        np: 1,
        d: [0, 0],
        hi1: 16383,
        lo2: 0,
        hi2: 0,
    },
    Def {
        name: "delay_on",
        np: 2,
        d: [1000, 0],
        hi1: 16383,
        lo2: 1,
        hi2: 16383,
    },
    Def {
        name: "tap",
        np: 2,
        d: [500, 100],
        hi1: 16383,
        lo2: 1,
        hi2: 16383,
    },
    Def {
        name: "delay_off",
        np: 1,
        d: [1000, 0],
        hi1: 16383,
        lo2: 0,
        hi2: 0,
    },
    Def {
        name: "delayed_latch",
        np: 1,
        d: [1000, 0],
        hi1: 16383,
        lo2: 0,
        hi2: 0,
    },
    Def {
        name: "greater_than",
        np: 2,
        d: [50, 0],
        hi1: 100,
        lo2: 0,
        hi2: 100,
    },
    Def {
        name: "less_than",
        np: 1,
        d: [50, 0],
        hi1: 100,
        lo2: 0,
        hi2: 0,
    },
    Def {
        name: "duty",
        np: 1,
        d: [1000, 0],
        hi1: 16383,
        lo2: 0,
        hi2: 0,
    },
];

/// The longest parameter `parse_u` accepts, in characters (leading zeros count).
const MAX_PARAM_LEN: usize = 6;

/// A number as the firmware reads it (`parse_u`): 1 to 6 digits only, within range.
fn number(s: &str, lo: u32, hi: u32) -> Option<u32> {
    if s.is_empty() || s.len() > MAX_PARAM_LEN || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let x: u64 = s.parse().ok()?;
    (x >= u64::from(lo) && x <= u64::from(hi)).then_some(x as u32)
}

impl Function {
    /// The function of a `Function` cell: the first word (cut at a space or tab) and its parameters. `None` if the
    /// firmware would not execute it (unknown name, a parameter that is not an integer in range, or extra parameters).
    pub fn read(cell: &str) -> Option<Self> {
        let cell = cell.trim_start_matches([' ', '\t']);
        let mut words = cell.split([' ', '\t']).filter(|p| !p.is_empty());
        let Some(name) = words.next() else {
            return Some(Self::Normal);
        };
        match name {
            "normal" => return Some(Self::Normal),
            "toggle" => return Some(Self::Toggle),
            _ => {}
        }
        let def = DEFS.iter().find(|d| d.name == name)?;
        let mut p = def.d;
        for (i, w) in words.enumerate() {
            if i >= def.np {
                return None;
            }
            p[i] = if i == 0 {
                number(w, 1, def.hi1)?
            } else {
                number(w, def.lo2, def.hi2)?
            };
        }
        Some(match name {
            "pulse" => Self::Pulse(p[0], p[1]),
            "repeat" => Self::Repeat(p[0], p[1]),
            "force_off" => Self::ForceOff(p[0]),
            "delay_on" => Self::DelayOn(p[0], p[1]),
            "tap" => Self::Tap(p[0], p[1]),
            "delay_off" => Self::DelayOff(p[0]),
            "delayed_latch" => Self::DelayedLatch(p[0]),
            "greater_than" => Self::GreaterThan(p[0], p[1]),
            "less_than" => Self::LessThan(p[0]),
            _ => Self::Duty(p[0]),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Like `parse_u` in `qs_run.c`: a parameter of more than 6 characters is rejected even if its value is in range.
    #[test]
    fn rejects_parameters_longer_than_six_characters() {
        assert_eq!(
            Function::read("pulse 000100 3"),
            Some(Function::Pulse(100, 3))
        );
        assert_eq!(Function::read("pulse 0000100 3"), None);
        assert_eq!(Function::read("pulse 100 0000003"), None);
    }
}
