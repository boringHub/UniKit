use super::CounterQuery;
use crate::core::ipc::{GpuReading, MetricState};
use ::windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE, IDXGIFactory1,
};
use std::{collections::BTreeMap, ptr};
use windows_sys::Win32::System::Performance::{
    PDH_CSTATUS_NEW_DATA, PDH_CSTATUS_VALID_DATA, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE,
    PDH_MORE_DATA, PdhGetFormattedCounterArrayW,
};

fn adapters() -> Vec<(String, GpuReading)> {
    let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else {
        return Vec::new();
    };
    let mut devices = Vec::new();
    for index in 0..32 {
        let Ok(adapter) = (unsafe { factory.EnumAdapters1(index) }) else {
            break;
        };
        let Ok(info) = (unsafe { adapter.GetDesc1() }) else {
            continue;
        };
        let name = String::from_utf16_lossy(&info.Description)
            .trim_end_matches('\0')
            .trim()
            .to_owned();
        if info.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0
            || (info.VendorId == 0x1414 && info.DeviceId == 0x8c)
            || name.eq_ignore_ascii_case("Microsoft Basic Render Driver")
        {
            continue;
        }
        let luid = info.AdapterLuid;
        let key = format!(
            "luid_0x{:08x}_0x{:08x}_",
            luid.HighPart as u32, luid.LowPart
        );
        if devices.iter().any(|(id, _)| id == &key) {
            continue;
        }
        devices.push((
            key,
            GpuReading {
                name,
                dedicated_mib: (info.DedicatedVideoMemory >> 20) as u32,
                used_mib: None,
                shared_mib: None,
                load: None,
            },
        ));
    }
    devices
}

fn values(handle: Option<usize>) -> Vec<(String, f64)> {
    let Some(handle) = handle else {
        return Vec::new();
    };
    let handle = ptr::with_exposed_provenance_mut(handle);
    let mut bytes = 0;
    let mut count = 0;
    let status = unsafe {
        PdhGetFormattedCounterArrayW(
            handle,
            PDH_FMT_DOUBLE,
            &mut bytes,
            &mut count,
            ptr::null_mut(),
        )
    };
    if status != PDH_MORE_DATA || bytes == 0 || bytes > 8 * 1024 * 1024 {
        return Vec::new();
    }
    let mut buffer = vec![0u64; (bytes as usize).div_ceil(size_of::<u64>())];
    let items = buffer.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
    if unsafe {
        PdhGetFormattedCounterArrayW(handle, PDH_FMT_DOUBLE, &mut bytes, &mut count, items)
    } != 0
    {
        return Vec::new();
    }
    let addresses = buffer.as_ptr_range();
    let end = addresses.end.addr();
    if count as usize > size_of_val(buffer.as_slice()) / size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>() {
        return Vec::new();
    }
    unsafe { std::slice::from_raw_parts(items, count as usize) }
        .iter()
        .filter_map(|item| {
            if !matches!(
                item.FmtValue.CStatus,
                PDH_CSTATUS_VALID_DATA | PDH_CSTATUS_NEW_DATA
            ) {
                return None;
            }
            let reading = unsafe { item.FmtValue.Anonymous.doubleValue };
            let address = item.szName.addr();
            if !(addresses.start.addr()..end).contains(&address)
                || !item.szName.is_aligned()
                || !reading.is_finite()
                || reading < 0.0
            {
                return None;
            }
            let text = unsafe { std::slice::from_raw_parts(item.szName, (end - address) / 2) };
            let length = text.iter().position(|value| *value == 0)?;
            Some((
                String::from_utf16_lossy(&text[..length]).to_ascii_lowercase(),
                reading,
            ))
        })
        .collect()
}

fn busiest_engine(key: &str, readings: &[(String, f64)]) -> Option<f64> {
    let mut totals = BTreeMap::new();
    for (instance, percent) in readings {
        if let Some((_, suffix)) = instance.split_once(key)
            && let Some((engine, _)) = suffix.split_once("_engtype_")
            && engine.contains("_eng_")
        {
            *totals.entry(engine).or_insert(0.0) += percent;
        }
    }
    totals
        .into_values()
        .reduce(f64::max)
        .map(|load| load.min(100.0))
}

pub struct GpuCounters {
    devices: Vec<(String, GpuReading)>,
    query: Option<CounterQuery>,
    engines: Option<usize>,
    dedicated: Option<usize>,
    shared: Option<usize>,
}

impl GpuCounters {
    pub fn open() -> Self {
        Self::from_devices(adapters())
    }

    pub fn refresh(&mut self) {
        let devices = adapters();
        if self.query.is_none()
            || !self
                .devices
                .iter()
                .map(|pair| &pair.0)
                .eq(devices.iter().map(|pair| &pair.0))
        {
            *self = Self::from_devices(devices);
        }
    }

    fn from_devices(devices: Vec<(String, GpuReading)>) -> Self {
        let query = if devices.is_empty() {
            None
        } else {
            CounterQuery::open()
        };
        let add = |path| query.as_ref().and_then(|query| query.add(path));
        Self {
            devices,
            engines: add(r"\GPU Engine(*)\Utilization Percentage"),
            dedicated: add(r"\GPU Adapter Memory(*)\Dedicated Usage"),
            shared: add(r"\GPU Adapter Memory(*)\Shared Usage"),
            query,
        }
    }

    pub fn sample(&mut self) -> (MetricState, Vec<GpuReading>) {
        let mut state = self
            .query
            .as_mut()
            .map_or(MetricState::Unavailable, CounterQuery::collect);
        let ready = matches!(state, MetricState::Ready);
        let engines = values(self.engines.filter(|_| ready));
        let dedicated = values(self.dedicated.filter(|_| ready));
        let shared = values(self.shared.filter(|_| ready));
        let devices: Vec<_> = self
            .devices
            .iter()
            .map(|(key, device)| {
                let memory = |readings: &[(String, f64)]| {
                    readings
                        .iter()
                        .filter(|(name, _)| name.starts_with(key))
                        .map(|(_, bytes)| *bytes)
                        .reduce(|left, right| left + right)
                        .map(|bytes| (bytes / 1048576.0).round() as u32)
                };
                GpuReading {
                    load: busiest_engine(key, &engines),
                    used_mib: memory(&dedicated),
                    shared_mib: memory(&shared),
                    ..device.clone()
                }
            })
            .collect();
        if ready && devices.iter().all(|device| device.load.is_none()) {
            state = MetricState::Unavailable;
        }
        (state, devices)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sums_processes_on_one_engine_without_adding_distinct_engines_or_devices() {
        let readings = [
            ("pid_10_luid_a_phys_0_eng_0_engtype_3d".into(), 30.0),
            ("pid_20_luid_a_phys_0_eng_0_engtype_3d".into(), 22.0),
            ("pid_30_luid_a_phys_0_eng_1_engtype_copy".into(), 40.0),
            ("pid_40_luid_b_phys_0_eng_0_engtype_3d".into(), 75.0),
        ];
        assert_eq!(busiest_engine("luid_a_", &readings), Some(52.0));
        assert_eq!(busiest_engine("luid_c_", &readings), None);
    }
}
