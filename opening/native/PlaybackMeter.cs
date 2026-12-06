using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// Only the Core Audio methods we call have typed arguments. The other
// declarations preserve the original COM vtable order.
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class DeviceEnumerator {}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevices { void EnumAudioEndpoints(int flow, uint state, out IDeviceList devices); }
[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDeviceList { void GetCount(out uint count); void Item(uint index, out IDevice device); }
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice {
    void Activate(ref Guid iid, uint context, IntPtr args, [MarshalAs(UnmanagedType.Interface)] out ISessionManager manager);
}
[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessionManager { void GetAudioSessionControl(); void GetSimpleAudioVolume(); void GetSessionEnumerator(out ISessions sessions); }
[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessions { void GetCount(out int count); void GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session); }
[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISession {
    void GetState(out int state);
    void GetDisplayName(); void SetDisplayName(); void GetIconPath(); void SetIconPath();
    void GetGroupingParam(); void SetGroupingParam(); void RegisterAudioSessionNotification(); void UnregisterAudioSessionNotification();
    void GetSessionIdentifier(); void GetSessionInstanceIdentifier();
    [PreserveSig] int GetProcessId(out uint pid);
}
[ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPeak { void GetPeakValue(out float peak); }

static class PlaybackMeter {
    static void Release(object value) { if (value != null) Marshal.ReleaseComObject(value); }

    static int PlayerId(string executable) {
        int match = 0;
        foreach (Process process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(executable))) {
            using (process) {
                try {
                    if (String.Equals(process.MainModule.FileName, executable, StringComparison.OrdinalIgnoreCase))
                        match = match == 0 ? process.Id : -1;
                } catch (System.ComponentModel.Win32Exception) {} catch (InvalidOperationException) {}
            }
        }
        return match;
    }

    static void Collect(IDevice device, int player, List<IPeak> meters) {
        ISessionManager manager = null;
        ISessions sessions = null;
        try {
            Guid iid = typeof(ISessionManager).GUID;
            device.Activate(ref iid, 23, IntPtr.Zero, out manager);
            manager.GetSessionEnumerator(out sessions);
            int count;
            sessions.GetCount(out count);
            for (int i = 0; i < count; i++) {
                object control = null;
                try {
                    sessions.GetSession(i, out control);
                    ISession session = (ISession)control;
                    uint pid;
                    int state;
                    session.GetState(out state);
                    if (state == 1 && session.GetProcessId(out pid) == 0 && pid == player) {
                        meters.Add((IPeak)control);
                        control = null; // The list now owns this COM reference.
                    }
                } catch (COMException) {} catch (InvalidCastException) {}
                finally { Release(control); }
            }
        } finally { Release(sessions); Release(manager); }
    }

    static void FindMeters(string executable, List<IPeak> meters) {
        int pid = PlayerId(executable);
        if (pid <= 0) return;
        IDevices devices = null;
        IDeviceList list = null;
        try {
            devices = (IDevices)new DeviceEnumerator();
            devices.EnumAudioEndpoints(0, 1, out list); // Active render endpoints, including non-default devices.
            uint count;
            list.GetCount(out count);
            for (uint i = 0; i < count; i++) {
                IDevice device = null;
                try { list.Item(i, out device); Collect(device, pid, meters); }
                catch (COMException) {}
                finally { Release(device); }
            }
        } finally { Release(list); Release(devices); }
    }

    [MTAThread]
    static int Main(string[] args) {
        if (args.Length != 1) return 2;
        string executable = Path.GetFullPath(args[0]);
        // Also exit if the parent bridge disappears without an orderly shutdown.
        Thread watcher = new Thread(delegate() { try { Console.In.ReadLine(); } finally { Environment.Exit(0); } });
        watcher.IsBackground = true;
        watcher.Start();
        List<IPeak> meters = new List<IPeak>();
        Stopwatch clock = Stopwatch.StartNew();
        long refresh = 0;
        while (true) {
            if (clock.ElapsedMilliseconds >= refresh) {
                foreach (IPeak meter in meters) Release(meter);
                meters.Clear();
                try { FindMeters(executable, meters); } catch (COMException) {}
                refresh = clock.ElapsedMilliseconds + 2000;
            }
            int level = -1; // An unavailable meter is different from a measured zero.
            foreach (IPeak meter in meters) {
                try {
                    float peak;
                    meter.GetPeakValue(out peak);
                    level = Math.Max(level, (int)Math.Round(1000000 * Math.Min(1f, Math.Max(0f, peak))));
                } catch (COMException) {}
            }
            try { Console.WriteLine(level); } catch (IOException) { return 0; }
            Thread.Sleep(80);
        }
    }
}
