// Windows private-state transport. No PowerShell, CLR, profiles or module
// loader participate in startup. All requests arrive over anonymous pipes;
// stdout contains only the bounded protocol and stderr is never used.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <winsvc.h>
#include <aclapi.h>
#include <wincrypt.h>
#include <tlhelp32.h>
#include <appmodel.h>
#include <userenv.h>
#include <restartmanager.h>
#include <shellapi.h>
#include <propsys.h>
#include <propkey.h>
#include <array>
#include <limits>
#include <optional>
#include <cstring>
#include <string>
#include <string_view>
#include <vector>
#include <stdexcept>
#include <cstdint>

#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "userenv.lib")

namespace {
constexpr size_t MaxValue = 1024 * 1024;
constexpr size_t MaxLine = 1400000;
struct Failure {};
void require(bool value) { if (!value) throw Failure{}; }

// Owners release OS allocations even when verification fails. Sensitive
// buffers are wiped before release; no OS error text or plaintext is logged.
struct Handle {
  HANDLE value = INVALID_HANDLE_VALUE;
  explicit Handle(HANDLE h) : value(h) {}
  ~Handle() { if (value != INVALID_HANDLE_VALUE && value != nullptr) CloseHandle(value); }
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
};
struct Local {
  HLOCAL value = nullptr;
  ~Local() { if (value) LocalFree(value); }
};
struct Bytes {
  std::vector<BYTE> value;
  explicit Bytes(size_t size = 0) : value(size) {}
  ~Bytes() { if (!value.empty()) SecureZeroMemory(value.data(), value.size()); }
  Bytes(const Bytes&) = delete;
  Bytes& operator=(const Bytes&) = delete;
};
struct Text {
  std::string value;
  ~Text() { if (!value.empty()) SecureZeroMemory(value.data(), value.size()); }
};
void write(std::string_view value) {
  while (!value.empty()) {
    DWORD count = 0;
    require(WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), value.data(),
      static_cast<DWORD>(value.size()), &count, nullptr) && count > 0);
    value.remove_prefix(count);
  }
}
void phase(std::string_view id, std::string_view name) {
  write("{\"id\":\""); write(id); write("\",\"phase\":\""); write(name); write("\"}\n");
}
void encode(const BYTE* data, DWORD size, Text& output) {
  DWORD length = 0;
  constexpr DWORD flags = CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF;
  require(CryptBinaryToStringA(data, size, flags, nullptr, &length) != FALSE);
  output.value.resize(length);
  require(CryptBinaryToStringA(data, size, flags, output.value.data(), &length) != FALSE);
  // CryptBinaryToString includes the terminator in the queried allocation.
  output.value.resize(length);
  if (!output.value.empty() && output.value.back() == '\0') output.value.pop_back();
}
void decode(std::string_view input, Bytes& output, size_t limit = MaxValue) {
  require(!input.empty() && input.size() % 4 == 0 && input.size() <= MaxLine);
  bool padding = false;
  size_t paddingCount = 0;
  for (char c : input) {
    if (c == '=') { padding = true; require(++paddingCount <= 2); }
    else require(!padding && ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
      (c >= '0' && c <= '9') || c == '+' || c == '/'));
  }
  DWORD size = 0;
  require(CryptStringToBinaryA(input.data(), static_cast<DWORD>(input.size()),
    CRYPT_STRING_BASE64 | CRYPT_STRING_STRICT, nullptr, &size, nullptr, nullptr) != FALSE);
  require(size > 0 && size <= limit);
  output.value.resize(size);
  require(CryptStringToBinaryA(input.data(), static_cast<DWORD>(input.size()),
    CRYPT_STRING_BASE64 | CRYPT_STRING_STRICT, output.value.data(), &size, nullptr, nullptr) != FALSE);
  Text canonical;
  encode(output.value.data(), size, canonical);
  require(canonical.value == input);
}

// Apply one predicate to both the fresh descriptor and the post-write readback.
// This is deliberately not an ACL-result cache: every request opens the exact
// object, obtains the current token SID and reads owner + DACL from that handle.
// A failed descriptor read/control query is an operation failure, not evidence
// that a path is private. A valid but different policy takes the ordinary repair
// path below, including its independent fresh verification.
bool privateDescriptorMatches(PSECURITY_DESCRIPTOR descriptor, PSID owner,
    PACL acl, PSID sid, DWORD inheritance) {
  SECURITY_DESCRIPTOR_CONTROL control = 0;
  DWORD revision = 0;
  require(GetSecurityDescriptorControl(descriptor, &control, &revision) != FALSE);
  if (!owner || !IsValidSid(owner) || !EqualSid(owner, sid) || !acl ||
      !IsValidAcl(acl) || acl->AceCount != 1 || !(control & SE_DACL_PROTECTED)) return false;
  void* rawAce = nullptr;
  require(GetAce(acl, 0, &rawAce) != FALSE);
  const auto* ace = static_cast<ACCESS_ALLOWED_ACE*>(rawAce);
  // Check type/size before treating the ACE body as an ordinary allowed SID.
  // Inherited/deny/object ACEs, extra principals, partial masks and the wrong
  // file/directory inheritance flags must never qualify for the no-write path.
  if (ace->Header.AceType != ACCESS_ALLOWED_ACE_TYPE ||
      ace->Header.AceSize != sizeof(ACCESS_ALLOWED_ACE) - sizeof(DWORD) + GetLengthSid(sid) ||
      ace->Header.AceFlags != inheritance || ace->Mask != FILE_ALL_ACCESS) return false;
  PSID aceSid = const_cast<DWORD*>(&ace->SidStart);
  return IsValidSid(aceSid) && EqualSid(aceSid, sid);
}

// Codex can grant its local sandbox group inherited ReadAndExecute on
// profile files. Accept only that existing read footprint on Claude's index.
// A positive mask excludes every write, delete, permission and ownership bit,
// including any additional grant to the same SID in a different ACE.
bool isInheritedCodexReader(const ACCESS_ALLOWED_ACE& ace, PSID trustee) {
  constexpr DWORD readExecute = FILE_GENERIC_READ | FILE_GENERIC_EXECUTE;
  if (!(ace.Header.AceFlags & INHERITED_ACE) || (ace.Mask & ~readExecute) != 0) return false;

  // Resolve one fixed machine-qualified alias, never a name supplied by
  // the record, its ACL or the environment. A domain namesake or a local
  // user with this name must not qualify. A missing group is not evidence.
  wchar_t machine[MAX_COMPUTERNAME_LENGTH + 1]{};
  DWORD machineSize = MAX_COMPUTERNAME_LENGTH + 1;
  if (!GetComputerNameW(machine, &machineSize)) return false;
  const std::wstring name = std::wstring(machine) + L"\\CodexSandboxUsers";
  wchar_t domain[MAX_COMPUTERNAME_LENGTH + 1]{};
  DWORD domainSize = MAX_COMPUTERNAME_LENGTH + 1;
  alignas(DWORD) BYTE group[SECURITY_MAX_SID_SIZE]{};
  DWORD groupSize = sizeof(group);
  SID_NAME_USE use{};
  return LookupAccountNameW(nullptr, name.c_str(), group, &groupSize, domain, &domainSize, &use)
      && use == SidTypeAlias
      && CompareStringOrdinal(domain, -1, machine, -1, TRUE) == CSTR_EQUAL
      && EqualSid(trustee, group);
}

// Claude creates these files with inherited profile permissions. Replacing
// their DACL with Fippo's own private-state ACL could lock the package out.
// Check every effective grant without changing the owner or the DACL.
void readClaudeRecord(std::string_view id, HANDLE file, const BY_HANDLE_FILE_INFORMATION& info,
    PSID owner, PACL acl, PSID sid) {
  phase(id, "dacl_verify");
  require(EqualSid(owner, sid) && acl && IsValidAcl(acl));
  struct PackageSid {
    PSID value = nullptr;
    ~PackageSid() { if (value) FreeSid(value); }
  } package;
  for (DWORD i = 0; i < acl->AceCount; ++i) {
    void* raw = nullptr;
    require(GetAce(acl, i, &raw) != FALSE);
    const auto* header = static_cast<const ACE_HEADER*>(raw);
    if ((header->AceFlags & INHERIT_ONLY_ACE) || header->AceType == ACCESS_DENIED_ACE_TYPE) continue;
    require(header->AceType == ACCESS_ALLOWED_ACE_TYPE && header->AceSize >= sizeof(ACCESS_ALLOWED_ACE));
    auto* ace = static_cast<ACCESS_ALLOWED_ACE*>(raw);
    PSID trustee = &ace->SidStart;
    require(IsValidSid(trustee) != FALSE);
    if (EqualSid(trustee, sid) || IsWellKnownSid(trustee, WinLocalSystemSid)
        || IsWellKnownSid(trustee, WinBuiltinAdministratorsSid)) continue;
    if (!package.value) {
      require(SUCCEEDED(DeriveAppContainerSidFromAppContainerName(L"Claude_pzs8sxrjxfjjc", &package.value)));
    }
    require(EqualSid(trustee, package.value) || isInheritedCodexReader(*ace, trustee));
  }

  // Read the very object whose descriptor was checked. A partially written
  // or oversized index must not supply navigation evidence. No path or
  // native error is returned to the caller on failure.
  require(info.nFileSizeHigh == 0 && info.nFileSizeLow > 0 && info.nFileSizeLow <= MaxValue);
  Bytes bytes(info.nFileSizeLow);
  DWORD count = 0;
  require(ReadFile(file, bytes.value.data(), info.nFileSizeLow, &count, nullptr) && count == info.nFileSizeLow);
  Text encoded;
  encode(bytes.value.data(), count, encoded);
  write("{\"id\":\""); write(id); write("\",\"ok\":true,\"value\":\""); write(encoded.value); write("\"}\n");
}

void privatePathRequest(std::string_view id, std::string_view kind, std::string_view encodedPath) {
  phase(id, "path_decode");
  Bytes pathBytes;
  decode(encodedPath, pathBytes, 12000);
  const auto* utf8 = reinterpret_cast<const char*>(pathBytes.value.data());
  int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8,
    static_cast<int>(pathBytes.value.size()), nullptr, 0);
  require(length > 0);
  std::wstring path(static_cast<size_t>(length), L'\0');
  require(MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8,
    static_cast<int>(pathBytes.value.size()), path.data(), length) == length);
  require(path.find(L'\0') == std::wstring::npos);
  const bool claude = kind == "claude-record";
  if (claude) {
    // Roaming and its MSIX redirect share the Claude directory. The separate
    // Claude-Data store puts the index directly under the package family.
    // Match the exact parent of the last index, never a generic sessions
    // folder or a different package. Both layouts share the same ID checks.
    constexpr std::wstring_view index = L"\\claude-code-sessions\\";
    const size_t start = path.rfind(index);
    require(start != std::wstring::npos);
    const auto parent = std::wstring_view(path).substr(0, start);
    const auto endsWith = [parent](std::wstring_view suffix) {
      return parent.size() >= suffix.size() && parent.substr(parent.size() - suffix.size()) == suffix;
    };
    require(endsWith(L"\\Claude") || endsWith(L"\\Claude-Data\\claude_pzs8sxrjxfjjc"));
    auto tail = std::wstring_view(path).substr(start + index.size());
    const auto consumeId = [&tail](std::wstring_view delimiter) {
      constexpr size_t width = 36;
      require(tail.size() >= width && tail.substr(width, delimiter.size()) == delimiter);
      require(tail.substr(0, width).find_first_not_of(L"0123456789abcdefABCDEF-") == std::wstring_view::npos);
      tail.remove_prefix(width + delimiter.size());
    };
    consumeId(L"\\");       // account
    consumeId(L"\\local_"); // organization
    consumeId(L".json");    // host tab
    require(tail.empty());
  }

  phase(id, "identity");
  HANDLE rawToken = nullptr;
  require(OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &rawToken) != FALSE);
  Handle token(rawToken);
  DWORD size = 0;
  GetTokenInformation(token.value, TokenUser, nullptr, 0, &size);
  require(size > 0 && size < 65536);
  Bytes tokenInfo(size);
  require(GetTokenInformation(token.value, TokenUser, tokenInfo.value.data(), size, &size) != FALSE);
  PSID sid = reinterpret_cast<TOKEN_USER*>(tokenInfo.value.data())->User.Sid;
  require(IsValidSid(sid) != FALSE);

  // Work on one open object throughout read/write/verification. Opening the
  // final reparse point itself and rejecting it prevents following a junction
  // or symlink. No SACL access, privilege adjustment or administrator token is
  // requested. WRITE_OWNER is requested only for an actual owner correction.
  Handle target(CreateFileW(path.c_str(), claude ? GENERIC_READ : READ_CONTROL | WRITE_DAC,
    FILE_SHARE_READ | FILE_SHARE_DELETE | (claude ? 0 : FILE_SHARE_WRITE), nullptr, OPEN_EXISTING,
    FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
  require(target.value != INVALID_HANDLE_VALUE);
  BY_HANDLE_FILE_INFORMATION info{};
  require(GetFileInformationByHandle(target.value, &info) != FALSE);
  require(!(info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT));
  require(((info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) == (kind == "directory"));

  phase(id, "owner_read");
  PSID owner = nullptr;
  PACL currentAcl = nullptr;
  Local ownerDescriptor;
  require(GetSecurityInfo(target.value, SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
    &owner, nullptr, &currentAcl, nullptr, &ownerDescriptor.value) == ERROR_SUCCESS);
  require(owner && IsValidSid(owner));
  if (claude) {
    readClaudeRecord(id, target.value, info, owner, currentAcl, sid);
    return;
  }
  DWORD inheritance = kind == "directory" ? CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE : 0;
  if (privateDescriptorMatches(ownerDescriptor.value, owner, currentAcl, sid, inheritance)) {
    // Reapplying an unchanged inheritable DACL makes Windows walk an expanding
    // cache's children on EVERY file write. Freshly verifying the same strict
    // policy avoids that quadratic work without trusting a prior request or
    // granting authority over any child; each child still has its own check.
    phase(id, "dacl_verify");
    return;
  }
  if (!EqualSid(owner, sid)) {
    phase(id, "owner_write");
    Handle ownerTarget(CreateFileW(path.c_str(), WRITE_OWNER | READ_CONTROL,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
      FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
    require(ownerTarget.value != INVALID_HANDLE_VALUE);
    BY_HANDLE_FILE_INFORMATION ownerInfo{};
    require(GetFileInformationByHandle(ownerTarget.value, &ownerInfo) != FALSE);
    require(ownerInfo.dwVolumeSerialNumber == info.dwVolumeSerialNumber &&
      ownerInfo.nFileIndexHigh == info.nFileIndexHigh && ownerInfo.nFileIndexLow == info.nFileIndexLow);
    require(SetSecurityInfo(ownerTarget.value, SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION,
      sid, nullptr, nullptr, nullptr) == ERROR_SUCCESS);
  }

  phase(id, "dacl_write");
  DWORD aclSize = static_cast<DWORD>(sizeof(ACL) + sizeof(ACCESS_ALLOWED_ACE) - sizeof(DWORD)) + GetLengthSid(sid);
  Bytes aclBuffer(aclSize);
  auto* acl = reinterpret_cast<PACL>(aclBuffer.value.data());
  require(InitializeAcl(acl, aclSize, ACL_REVISION) != FALSE);
  require(AddAccessAllowedAceEx(acl, ACL_REVISION, inheritance, FILE_ALL_ACCESS, sid) != FALSE);
  require(SetSecurityInfo(target.value, SE_FILE_OBJECT,
    DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
    nullptr, nullptr, acl, nullptr) == ERROR_SUCCESS);

  phase(id, "dacl_verify");
  Local verified;
  PACL actualAcl = nullptr;
  require(GetSecurityInfo(target.value, SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
    &owner, nullptr, &actualAcl, nullptr, &verified.value) == ERROR_SUCCESS);
  require(privateDescriptorMatches(verified.value, owner, actualAcl, sid, inheritance));
}

void dpapi(std::string_view id, std::string_view kind, std::string_view entropyText, std::string_view inputText) {
  Bytes entropy, input;
  decode(entropyText, entropy, 32); require(entropy.value.size() == 32);
  decode(inputText, input);
  DATA_BLOB inputBlob{ static_cast<DWORD>(input.value.size()), input.value.data() };
  DATA_BLOB entropyBlob{ static_cast<DWORD>(entropy.value.size()), entropy.value.data() };
  DATA_BLOB output{};
  // No LOCAL_MACHINE flag: ciphertext stays bound to the current user and
  // the exact origin entropy used by the previous ProtectedData implementation.
  BOOL ok = kind == "protect"
    ? CryptProtectData(&inputBlob, nullptr, &entropyBlob, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)
    : CryptUnprotectData(&inputBlob, nullptr, &entropyBlob, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output);
  Local allocation;
  allocation.value = output.pbData;
  try {
    require(ok && output.cbData > 0 && output.cbData <= MaxValue);
    Text encoded;
    encode(output.pbData, output.cbData, encoded);
    write("{\"id\":\""); write(id); write("\",\"ok\":true,\"value\":\""); write(encoded.value); write("\"}\n");
  } catch (...) {
    if (output.pbData) SecureZeroMemory(output.pbData, output.cbData);
    throw;
  }
  SecureZeroMemory(output.pbData, output.cbData);
}

void request(std::string_view line) {
  std::vector<std::string_view> fields;
  size_t start = 0;
  for (;;) {
    size_t tab = line.find('\t', start);
    fields.push_back(line.substr(start, tab == std::string_view::npos ? tab : tab - start));
    if (tab == std::string_view::npos) break;
    require(fields.size() < 4); start = tab + 1;
  }
  // Invalid framing terminates the process before any path/credential action.
  require(fields.size() >= 3 && !fields[0].empty() && fields[0].size() <= 16);
  for (char c : fields[0]) require(c >= '0' && c <= '9');
  const auto id = fields[0], kind = fields[1];
  try {
    if (kind == "file" || kind == "directory" || kind == "claude-record") {
      require(fields.size() == 3 && line.size() <= 16384);
      privatePathRequest(id, kind, fields[2]);
      if (kind != "claude-record") {
        write("{\"id\":\""); write(id); write("\",\"ok\":true}\n");
      }
    } else {
      require((kind == "protect" || kind == "unprotect") && fields.size() == 4);
      dpapi(id, kind, fields[2], fields[3]);
    }
  } catch (...) {
    write("{\"id\":\""); write(id); write("\",\"ok\":false}\n");
    throw; // Failed private operations never continue with a partially trusted state.
  }
}
}



// Fixed PUBLIC metadata query, separate from readiness/private requests and
// console presentation. AppModel selects only this user's registered Codex
// main package. Ambiguity during an update is unavailable, never "newest".
// The returned path is data: this mode never launches, copies or changes it.
std::wstring currentCodexPackagePath() {
  constexpr PCWSTR family = L"OpenAI.Codex_2p2nqsd0c76g0";
  UINT32 count = 0, length = 0;
  LONG status = FindPackagesByPackageFamily(family, PACKAGE_FILTER_HEAD,
    &count, nullptr, &length, nullptr, nullptr);
  if (status == ERROR_SUCCESS && count == 0) {
    return {};
  }
  require(status == ERROR_INSUFFICIENT_BUFFER && count == 1 && length > 0 && length < 32768);
  std::vector<PWSTR> names(count);
  std::vector<WCHAR> buffer(length);
  std::vector<UINT32> properties(count);
  require(FindPackagesByPackageFamily(family, PACKAGE_FILTER_HEAD, &count,
    names.data(), &length, buffer.data(), properties.data()) == ERROR_SUCCESS && count == 1);
  require(!(properties[0] & (PACKAGE_PROPERTY_FRAMEWORK | PACKAGE_PROPERTY_RESOURCE |
    PACKAGE_PROPERTY_BUNDLE | PACKAGE_PROPERTY_DEVELOPMENT_MODE)));
  UINT32 pathLength = 0;
  require(GetPackagePathByFullName(names[0], &pathLength, nullptr) == ERROR_INSUFFICIENT_BUFFER
    && pathLength > 1 && pathLength < 32768);
  std::vector<WCHAR> packagePath(pathLength);
  require(GetPackagePathByFullName(names[0], &pathLength, packagePath.data()) == ERROR_SUCCESS);
  return std::wstring(packagePath.data());
}
int codexPackagePath() {
  const auto packagePath = currentCodexPackagePath();
  if (packagePath.empty()) { write("{\"schemaVersion\":1,\"state\":\"unavailable\"}\n"); return 0; }
  int utf8Length = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, packagePath.c_str(),
    -1, nullptr, 0, nullptr, nullptr);
  require(utf8Length > 1 && utf8Length < 16384);
  Text utf8;
  utf8.value.resize(static_cast<size_t>(utf8Length));
  require(WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, packagePath.c_str(), -1,
    utf8.value.data(), utf8Length, nullptr, nullptr) == utf8Length);
  Text encoded;
  encode(reinterpret_cast<const BYTE*>(utf8.value.data()), static_cast<DWORD>(utf8Length - 1), encoded);
  write("{\"schemaVersion\":1,\"state\":\"available\",\"pathBase64\":\"");
  write(encoded.value); write("\"}\n"); return 0;
}

// Both Desktop discovery and Restart Manager act on processes owned by the
// calling Windows user. Keep the SID buffers alive until EqualSid returns.
bool sameProcessUser(HANDLE parent) {
  HANDLE rawCurrent = nullptr, rawParent = nullptr;
  require(OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &rawCurrent) != FALSE);
  Handle currentToken(rawCurrent);
  require(OpenProcessToken(parent, TOKEN_QUERY, &rawParent) != FALSE);
  Handle parentToken(rawParent);
  auto user = [](HANDLE token, Bytes& bytes) {
    DWORD size = 0;
    GetTokenInformation(token, TokenUser, nullptr, 0, &size);
    require(size > 0 && size < 65536); bytes.value.resize(size);
    require(GetTokenInformation(token, TokenUser, bytes.value.data(), size, &size) != FALSE);
    return reinterpret_cast<TOKEN_USER*>(bytes.value.data())->User.Sid;
  };
  Bytes currentUser, parentUser;
  return EqualSid(user(currentToken.value, currentUser), user(parentToken.value, parentUser)) != FALSE;
}

// Resolve Restart Manager from the loaded system library. The typed pointer
// preserves the SDK calling convention for x86 as well as x64 and ARM64.
template<class T> T restartManagerFunction(HMODULE module, const char* name) {
  const auto address = GetProcAddress(module, name);
  require(address != nullptr);
  T result = nullptr;
  static_assert(sizeof(result) == sizeof(address));
  std::memcpy(&result, &address, sizeof(result));
  return result;
}

struct DesktopIdentity { DWORD pid; FILETIME created; };
std::optional<DesktopIdentity> currentCodexDesktop() {
  const auto root=currentCodexPackagePath();require(!root.empty());
  DWORD session=0;require(ProcessIdToSessionId(GetCurrentProcessId(),&session)!=FALSE);
  struct Item { DWORD pid,parent;FILETIME created;HANDLE handle; };
  struct Items { std::vector<Item> values;~Items(){for(const auto& item:values)CloseHandle(item.handle);} } items;
  Handle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0));require(snapshot.value!=INVALID_HANDLE_VALUE);
  PROCESSENTRY32W entry{};entry.dwSize=sizeof(entry);require(Process32FirstW(snapshot.value,&entry)!=FALSE);
  do {
    if(_wcsicmp(entry.szExeFile,L"ChatGPT.exe")!=0 && _wcsicmp(entry.szExeFile,L"Codex.exe")!=0)continue;
    DWORD targetSession=0;
    if(!ProcessIdToSessionId(entry.th32ProcessID,&targetSession)){require(GetLastError()==ERROR_INVALID_PARAMETER);continue;}
    if(targetSession!=session)continue;
    Handle process(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,entry.th32ProcessID));
    if(!process.value){require(GetLastError()==ERROR_INVALID_PARAMETER);continue;}
    if(WaitForSingleObject(process.value,0)==WAIT_OBJECT_0)continue;
    wchar_t image[32768]{};DWORD length=32768;
    require(QueryFullProcessImageNameW(process.value,0,image,&length)!=FALSE);
    if(_wcsicmp(image,(root+L"\\app\\ChatGPT.exe").c_str())!=0
      && _wcsicmp(image,(root+L"\\app\\Codex.exe").c_str())!=0)continue;
    if(!sameProcessUser(process.value))continue;
    FILETIME created{},exited{},kernel{},user{};
    require(GetProcessTimes(process.value,&created,&exited,&kernel,&user)!=FALSE);
    require(items.values.size()<256);
    items.values.push_back({entry.th32ProcessID,entry.th32ParentProcessID,created,process.value});process.value=nullptr;
  }while(Process32NextW(snapshot.value,&entry));
  require(GetLastError()==ERROR_NO_MORE_FILES);
  std::optional<DesktopIdentity> selected;
  for(const auto& item:items.values){
    bool child=false;
    for(const auto& other:items.values)if(other.pid==item.parent && CompareFileTime(&other.created,&item.created)<=0){child=true;break;}
    if(child)continue;
    // Electron renderers share the executable. The one application root is the
    // process whose original parent is outside this exact package/user/session
    // tree. Keep all handles through selection; parent creation time excludes
    // PID reuse. A tray-hidden root is still running, never a stopped GUI.
    require(!selected.has_value());selected=DesktopIdentity{item.pid,item.created};
  }
  require(items.values.empty()||selected.has_value());return selected;
}
int inspectCodexDesktop(){
  const auto current=currentCodexDesktop();
  if(!current){write("{\"schemaVersion\":1,\"state\":\"stopped\",\"generation\":null}\n");return 0;}
  ULARGE_INTEGER time{};time.LowPart=current->created.dwLowDateTime;time.HighPart=current->created.dwHighDateTime;
  write("{\"schemaVersion\":1,\"state\":\"running\",\"generation\":\"");
  write(std::to_string(current->pid));write(":");write(std::to_string(time.QuadPart+504911232000000000ULL));write("\"}\n");return 0;
}

// Desktop and the packaged service each get a full exit window after the OS
// accepts their own shutdown request. Slow cleanup under load can outlast the
// request itself. A timeout never authorizes a second request or a forced exit.
constexpr DWORD CodexExitTimeoutMs = 30'000;

// Closing a window can leave the Electron application in the system tray.
// Restart Manager's NORMAL shutdown asks the exact application to exit, including
// its normal cleanup; there is deliberately no force flag/TerminateProcess.
// This public maintenance mode is separate from private ACL/DPAPI startup.
int closeCodexDesktop(std::string_view generation) {
  const auto colon = generation.find(':');
  require(colon != std::string_view::npos && generation.find(':', colon + 1) == std::string_view::npos);
  const auto number = [](std::string_view value) {
    require(!value.empty() && value.size() <= 20 && value.front() != '0');
    uint64_t result = 0;
    for (const char c : value) {
      require(c >= '0' && c <= '9' && result <= (std::numeric_limits<uint64_t>::max() - (c-'0')) / 10);
      result = result * 10 + (c-'0');
    }
    return result;
  };
  const uint64_t pid = number(generation.substr(0,colon)), ticks = number(generation.substr(colon+1));
  require(pid <= std::numeric_limits<DWORD>::max());
  const auto packageRoot = currentCodexPackagePath(); require(!packageRoot.empty());
  Handle process(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, static_cast<DWORD>(pid)));
  if (!process.value && GetLastError() == ERROR_INVALID_PARAMETER) {
    write("{\"schemaVersion\":1,\"state\":\"stopped\",\"generation\":null}\n"); return 0;
  }
  require(process.value && sameProcessUser(process.value));
  const auto app=currentCodexDesktop();require(app.has_value() && app->pid==pid);
  DWORD ownSession=0,targetSession=0;
  require(ProcessIdToSessionId(GetCurrentProcessId(),&ownSession) && ProcessIdToSessionId(static_cast<DWORD>(pid),&targetSession)
    && ownSession==targetSession);
  FILETIME created{},exited{},kernel{},user{};
  require(GetProcessTimes(process.value,&created,&exited,&kernel,&user));
  ULARGE_INTEGER fileTime{}; fileTime.LowPart=created.dwLowDateTime; fileTime.HighPart=created.dwHighDateTime;
  // .NET Process.StartTime uses the year-0001 epoch; Win32 FILETIME uses 1601.
  require(ticks >= 504911232000000000ULL && fileTime.QuadPart == ticks-504911232000000000ULL);
  wchar_t image[32768]{}; DWORD length=32768;
  require(QueryFullProcessImageNameW(process.value,0,image,&length));
  require(_wcsicmp(image,(packageRoot+L"\\app\\ChatGPT.exe").c_str())==0
    || _wcsicmp(image,(packageRoot+L"\\app\\Codex.exe").c_str())==0);
  // Load only the system DLL after all owner/session/package/generation checks.
  // Register ONE process, not a file/service: unrelated applications cannot be
  // pulled into the resource list. The original handle also excludes PID reuse.
  HMODULE library=LoadLibraryExW(L"rstrtmgr.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);require(library);
  try {
    const auto start=restartManagerFunction<decltype(&RmStartSession)>(library,"RmStartSession");
    const auto add=restartManagerFunction<decltype(&RmRegisterResources)>(library,"RmRegisterResources");
    const auto list=restartManagerFunction<decltype(&RmGetList)>(library,"RmGetList");
    const auto shutdown=restartManagerFunction<decltype(&RmShutdown)>(library,"RmShutdown");
    const auto end=restartManagerFunction<decltype(&RmEndSession)>(library,"RmEndSession");
    DWORD session=0;WCHAR key[CCH_RM_SESSION_KEY+1]{};require(start(&session,0,key)==ERROR_SUCCESS);
    try {
      RM_UNIQUE_PROCESS target{static_cast<DWORD>(pid),created};
      require(add(session,0,nullptr,1,&target,0,nullptr)==ERROR_SUCCESS);
      UINT needed=0,count=1;DWORD reboot=0;RM_PROCESS_INFO info{};
      require(list(session,&needed,&count,&info,&reboot)==ERROR_SUCCESS && count==1 && reboot==0
        && info.Process.dwProcessId==target.dwProcessId && CompareFileTime(&info.Process.ProcessStartTime,&created)==0);
      require(shutdown(session,0,nullptr)==ERROR_SUCCESS); // NORMAL, never RmForceShutdown
      require(WaitForSingleObject(process.value,CodexExitTimeoutMs)==WAIT_OBJECT_0);
    } catch (...) { end(session);throw; }
    require(end(session)==ERROR_SUCCESS);
  } catch (...) { FreeLibrary(library);throw; }
  FreeLibrary(library);
  write("{\"schemaVersion\":1,\"state\":\"stopped\",\"generation\":null}\n");return 0;
}

// A packaged LocalSystem service can keep AppX in use after every GUI process
// exits. It is deliberately NOT added to Restart Manager's process resource
// list: service control has a separate journaled intent and ordinary SCM ACL.
// Never elevate, change that ACL/configuration, terminate a process, or accept
// a caller-supplied service/image. The OS-selected current-user package remains
// the only source of the executable identity, including after registration.
struct ServiceHandle {
  SC_HANDLE value;
  explicit ServiceHandle(SC_HANDLE handle):value(handle){}
  ~ServiceHandle(){if(value)CloseServiceHandle(value);}
  ServiceHandle(const ServiceHandle&)=delete;
};
SERVICE_STATUS_PROCESS codexServiceStatus(SC_HANDLE service) {
  SERVICE_STATUS_PROCESS status{};DWORD bytes=0;
  require(QueryServiceStatusEx(service,SC_STATUS_PROCESS_INFO,
    reinterpret_cast<BYTE*>(&status),sizeof(status),&bytes)!=FALSE);
  return status;
}
void verifyCodexServiceConfiguration(SC_HANDLE service,const std::wstring& packageRoot) {
  DWORD bytes=0;
  require(!QueryServiceConfigW(service,nullptr,0,&bytes)&&GetLastError()==ERROR_INSUFFICIENT_BUFFER
    &&bytes>=sizeof(QUERY_SERVICE_CONFIGW)&&bytes<65536);
  std::vector<BYTE> buffer(bytes);
  auto* config=reinterpret_cast<QUERY_SERVICE_CONFIGW*>(buffer.data());
  require(QueryServiceConfigW(service,config,bytes,&bytes)!=FALSE);
  require((config->dwServiceType&(SERVICE_WIN32_OWN_PROCESS|SERVICE_WIN32_SHARE_PROCESS))==SERVICE_WIN32_OWN_PROCESS
    &&config->lpServiceStartName&&_wcsicmp(config->lpServiceStartName,L"LocalSystem")==0
    &&config->lpBinaryPathName);
  std::wstring image(config->lpBinaryPathName);
  if(image.size()>1&&image.front()==L'"'&&image.back()==L'"')image=image.substr(1,image.size()-2);
  // No arguments, expansions, alternate core, old cached package or prefix
  // match is accepted. A stale/foreign registration is an explicit refusal.
  require(_wcsicmp(image.c_str(),(packageRoot+L"\\app\\resources\\codex-windows-sandbox-service.exe").c_str())==0);
}
void verifyCurrentCodexServiceConfiguration(SC_HANDLE service,const std::wstring& selectedRoot) {
  // A concurrent registration must not mix an old RM file identity with the
  // new package's SCM configuration. One admission uses one unchanged native
  // package root; a later invocation can observe the new registration normally.
  const auto current=currentCodexPackagePath();
  require(_wcsicmp(current.c_str(),selectedRoot.c_str())==0);
  verifyCodexServiceConfiguration(service,selectedRoot);
}
void requireCodexClientsStopped() {
  require(!currentCodexDesktop().has_value());
  Handle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0));require(snapshot.value!=INVALID_HANDLE_VALUE);
  PROCESSENTRY32W entry{};entry.dwSize=sizeof(entry);require(Process32FirstW(snapshot.value,&entry)!=FALSE);
  do {
    // Be conservative across users/sessions and relocated CLI copies too. A
    // potentially active client is a refusal, never a new process selector or
    // permission to stop another user's work. Native registration still rejects
    // a later resource race because neither force-shutdown option is used.
    require(_wcsicmp(entry.szExeFile,L"ChatGPT.exe")!=0&&_wcsicmp(entry.szExeFile,L"Codex.exe")!=0
      &&_wcsicmp(entry.szExeFile,L"codex-windows-sandbox-setup.exe")!=0);
  }while(Process32NextW(snapshot.value,&entry));
  require(GetLastError()==ERROR_NO_MORE_FILES);
}
void codexServiceReply(std::string_view state,std::string_view generation={}) {
  write("{\"schemaVersion\":1,\"state\":\"");write(state);write("\",\"generation\":");
  if(generation.empty())write("null");else{write("\"");write(generation);write("\"");}write("}\n");
}

// A service's ordinary STOP permission is independent of its process DACL.
// Packaged LocalSystem processes need not grant the interactive task either
// QUERY_LIMITED_INFORMATION or SYNCHRONIZE. Requiring those rights made even
// read-only admission fail while an administrator's diagnostic misleadingly
// passed. Do not repair that DACL, enable debug privileges or elevate instead.
//
// Restart Manager supplies the OS file-to-service association and the original
// PID/creation time without process-query rights. Register ONLY the exact image
// selected by AppModel + the independently verified SCM configuration. This
// session never registers a service/process selector and never calls shutdown
// or restart: normal SCM control remains the separately journaled effect.
struct ServiceObservationFailure:Failure {
  const char* stage;
  DWORD detail;
  ServiceObservationFailure(const char* value,DWORD number):stage(value),detail(number){}
};
void requireServiceObservation(bool value,const char* stage,DWORD detail=0) {
  // Only static stages/numeric API results enter this exception. Production
  // still returns its original unavailable DTO; the source-only hosted fixture
  // can retain a precise refusal without raw OS text, paths or identities.
  if(!value)throw ServiceObservationFailure(stage,detail);
}
struct PackageServiceImage {
  HMODULE library=nullptr;
  std::wstring executable;
  decltype(&RmStartSession) start=nullptr;
  decltype(&RmRegisterResources) add=nullptr;
  decltype(&RmGetList) list=nullptr;
  decltype(&RmEndSession) end=nullptr;
  explicit PackageServiceImage(const std::wstring& image):executable(image) {
    library=LoadLibraryExW(L"rstrtmgr.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
    requireServiceObservation(library!=nullptr,"rm_library",library?0:GetLastError());
    try {
      start=restartManagerFunction<decltype(&RmStartSession)>(library,"RmStartSession");
      add=restartManagerFunction<decltype(&RmRegisterResources)>(library,"RmRegisterResources");
      list=restartManagerFunction<decltype(&RmGetList)>(library,"RmGetList");
      end=restartManagerFunction<decltype(&RmEndSession)>(library,"RmEndSession");
    } catch (...) { FreeLibrary(library);library=nullptr;throw; }
  }
  ~PackageServiceImage(){if(library)FreeLibrary(library);}
  PackageServiceImage(const PackageServiceImage&)=delete;
  std::vector<RM_PROCESS_INFO> read() const {
    // Use a fresh owned observation session each time. A previous inventory or
    // RM's retained application status is not fresh generation/exit evidence.
    DWORD session=0;WCHAR key[CCH_RM_SESSION_KEY+1]{};
    const auto opened=start(&session,0,key);requireServiceObservation(opened==ERROR_SUCCESS,"rm_session",opened);
    std::vector<RM_PROCESS_INFO> result;
    try {
      LPCWSTR file=executable.c_str();const auto registered=add(session,1,&file,0,nullptr,0,nullptr);
      requireServiceObservation(registered==ERROR_SUCCESS,"rm_file_register",registered);
      // A growing/ambiguous inventory is refusal, never truncated success or
      // an unbounded retry. Reboot reasons concern unused RM control and grant
      // no authority; the complete metadata read must itself succeed.
      std::array<RM_PROCESS_INFO,16> items{};
      UINT needed=0,count=static_cast<UINT>(items.size());DWORD reboot=0;
      const auto listed=list(session,&needed,&count,items.data(),&reboot);
      requireServiceObservation(listed==ERROR_SUCCESS,"rm_file_list",listed);
      requireServiceObservation(count<=items.size()&&needed<=items.size(),"rm_inventory_bound",count);
      result.assign(items.begin(),items.begin()+static_cast<std::ptrdiff_t>(count));
    } catch (...) { end(session);throw; }
    const auto ended=end(session);requireServiceObservation(ended==ERROR_SUCCESS,"rm_end",ended);return result;
  }
};
bool packageServicePidPresent(DWORD pid,PCWSTR imageName=nullptr) {
  Handle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0));require(snapshot.value!=INVALID_HANDLE_VALUE);
  PROCESSENTRY32W entry{};entry.dwSize=sizeof(entry);require(Process32FirstW(snapshot.value,&entry)!=FALSE);
  do {if(entry.th32ProcessID==pid)return !imageName||_wcsicmp(entry.szExeFile,imageName)==0;}
  while(Process32NextW(snapshot.value,&entry));
  require(GetLastError()==ERROR_NO_MORE_FILES);return false;
}
void requireRegisteredRunningService(SC_HANDLE service,const SERVICE_STATUS_PROCESS& observed) {
  // This pair of SCM reads and the process snapshot prove only that Windows
  // reports its registered service running. Do not mint a process generation:
  // this observation can suppress a redundant restoration start, but cannot
  // target SCM stop or attest the loaded image, package version or GUI.
  require(observed.dwCurrentState==SERVICE_RUNNING&&observed.dwProcessId>0);
  require(packageServicePidPresent(observed.dwProcessId,L"codex-windows-sandbox-service.exe"));
  const auto fresh=codexServiceStatus(service);
  require(fresh.dwCurrentState==SERVICE_RUNNING&&fresh.dwProcessId==observed.dwProcessId);
}
// Restart Manager can label this real LocalSystem service RmCritical for an
// ordinary interactive caller while still identifying it by the exact image,
// service short name and process generation. The label reflects Restart Manager
// shutdown eligibility, not SCM identity or permission to control the service.
FILETIME packageServiceStartTime(const RM_PROCESS_INFO& info,DWORD pid,const std::wstring& serviceName) {
  requireServiceObservation(info.Process.dwProcessId==pid,"service_inventory_pid");
  requireServiceObservation(info.ApplicationType==RmService||info.ApplicationType==RmCritical,
    "service_inventory_type",static_cast<DWORD>(info.ApplicationType));
  requireServiceObservation(wcsnlen_s(info.strServiceShortName,CCH_RM_MAX_SVC_NAME+1)<=CCH_RM_MAX_SVC_NAME
    &&_wcsicmp(info.strServiceShortName,serviceName.c_str())==0,"service_inventory_name");
  const auto created=info.Process.ProcessStartTime;
  requireServiceObservation(created.dwLowDateTime!=0||created.dwHighDateTime!=0,"creation_time_missing");
  return created;
}
bool canRecoverPackageService(SC_HANDLE manager,PCWSTR serviceName,const std::wstring& root,DWORD expectedPid) {
  // Opening a handle is a read-only permission check. Both rights are needed
  // before closing the GUI: STOP to make registration possible, and START to
  // restore the previous service if AppX does not activate it on its own.
  ServiceHandle control(OpenServiceW(manager,serviceName,SERVICE_QUERY_CONFIG|SERVICE_QUERY_STATUS|SERVICE_STOP|SERVICE_START));
  if(!control.value&&GetLastError()==ERROR_ACCESS_DENIED)return false;
  require(control.value);
  verifyCodexServiceConfiguration(control.value,root);
  const auto status=codexServiceStatus(control.value);
  require(status.dwCurrentState==SERVICE_RUNNING&&status.dwProcessId==expectedPid);
  return (status.dwControlsAccepted&SERVICE_ACCEPT_STOP)!=0;
}
struct PackageServiceProcess {
  DWORD pid;
  FILETIME created{};
  PackageServiceImage image;
  std::wstring serviceName;
  PackageServiceProcess(DWORD selectedPid,const std::wstring& executable,const std::wstring& name)
    :pid(selectedPid),image(executable),serviceName(name) {
    // RM_UNIQUE_PROCESS supplies the OS PID + original creation time. Never
    // reduce that identity to a bare PID or open the LocalSystem process, even
    // with desired access zero (the ordinary-user native fixture refused that
    // open too). Fresh exact-file/SCM checks fence admission/stop; a later reused
    // PID cannot satisfy the original creation time, and blocks exit by snapshot.
    requireServiceObservation(pid>0,"service_pid");
    created=observation();
    const auto fresh=observation();
    requireServiceObservation(packageServicePidPresent(pid)&&CompareFileTime(&created,&fresh)==0,"generation_changed");
  }
  FILETIME observation() const {
    const auto entries=image.read();requireServiceObservation(entries.size()==1,"service_inventory_count",static_cast<DWORD>(entries.size()));
    return packageServiceStartTime(entries.front(),pid,serviceName);
  }
  void verify(DWORD freshPid) const {
    const auto current=observation();
    requireServiceObservation(freshPid==pid&&CompareFileTime(&created,&current)==0&&packageServicePidPresent(pid),"generation_recheck");
  }
  std::string generation() const {
    ULARGE_INTEGER time{};time.LowPart=created.dwLowDateTime;time.HighPart=created.dwHighDateTime;
    return std::to_string(pid)+":"+std::to_string(time.QuadPart+504911232000000000ULL);
  }
  void waitForExit(SC_HANDLE service) const {
    const auto started=GetTickCount64();
    do {
      const auto status=codexServiceStatus(service);
      // STOPPED alone can precede process exit. Join it with positive absence
      // from the complete OS process snapshot and an empty exact-image RM list.
      // PID reuse is conservative refusal; neither a new PID/generation nor a
      // different file user can masquerade as the original process exiting.
      const bool exited=status.dwCurrentState==SERVICE_STOPPED&&status.dwProcessId==0
        &&!packageServicePidPresent(pid)&&image.read().empty();
      // Charge even the last read to the original clock. A late observation
      // cannot report success, and a pending one cannot restart the wait.
      require(GetTickCount64()-started<CodexExitTimeoutMs);
      if(exited)return;
      Sleep(50);
    }while(true);
  }
};
int codexStagedPackage(std::string_view version) {
  // A retained MSIX is not proof that Windows staged it. Bind a read-only
  // staging query to the OS-selected exact family/architecture/publisher,
  // replacing ONLY its four-component numeric version. No path is returned.
  size_t parts=0,start=0;
  for(size_t end=0;end<=version.size();++end)if(end==version.size()||version[end]=='.'){
    require(end>start&&end-start<=5&&(end-start==1||version[start]!='0'));
    unsigned value=0;for(size_t i=start;i<end;++i){require(version[i]>='0'&&version[i]<='9');value=value*10+version[i]-'0';}
    require(value<=65535);++parts;start=end+1;
  }
  require(parts==4);
  const auto root=currentCodexPackagePath();require(!root.empty());
  auto name=root.substr(root.find_last_of(L"\\/")+1);
  const auto begin=name.find(L'_'),end=name.find(L'_',begin+1);
  require(begin!=std::wstring::npos&&end!=std::wstring::npos&&name.substr(0,begin)==L"OpenAI.Codex");
  name.replace(begin+1,end-begin-1,std::wstring(version.begin(),version.end()));
  UINT32 length=0;const auto status=GetStagedPackagePathByFullName(name.c_str(),&length,nullptr);
  if(status==ERROR_NOT_FOUND||status==ERROR_PATH_NOT_FOUND){codexServiceReply("absent");return 0;}
  require(status==ERROR_INSUFFICIENT_BUFFER&&length>1&&length<32768);
  std::vector<WCHAR> buffer(length);
  require(GetStagedPackagePathByFullName(name.c_str(),&length,buffer.data())==ERROR_SUCCESS);
  codexServiceReply("staged");return 0;
}
int codexService(std::string_view operation,std::string_view expected={}) {
  const bool restoration=operation=="restore-status",recovery=operation=="recovery-inspect";
  const bool observing=operation=="inspect"||restoration||recovery;
  require(observing||operation=="stop"||operation=="start");
  const auto root=currentCodexPackagePath();require(!root.empty());
  ServiceHandle manager(OpenSCManagerW(nullptr,nullptr,SC_MANAGER_CONNECT));require(manager.value);
  const DWORD access=SERVICE_QUERY_CONFIG|SERVICE_QUERY_STATUS
    |(operation=="stop"?SERVICE_STOP:operation=="start"?SERVICE_START:0);
  ServiceHandle service(OpenServiceW(manager.value,L"CodexSandboxService.OpenAI.Codex",access));
  if(!service.value){
    require(observing&&GetLastError()==ERROR_SERVICE_DOES_NOT_EXIST);
    if(restoration)require(_wcsicmp(currentCodexPackagePath().c_str(),root.c_str())==0);
    codexServiceReply("absent");return 0;
  }
  verifyCodexServiceConfiguration(service.value,root);
  auto status=codexServiceStatus(service.value);
  if(operation=="start"){
    // A start has its own durable intent. Unknown/partial starts are observed
    // by later inspect calls; this mode never waits/retries StartService.
    require(status.dwCurrentState==SERVICE_STOPPED&&status.dwProcessId==0);
    verifyCurrentCodexServiceConfiguration(service.value,root);
    PackageServiceImage image(root+L"\\app\\resources\\codex-windows-sandbox-service.exe");require(image.read().empty());
    require(StartServiceW(service.value,0,nullptr)!=FALSE);
    codexServiceReply("starting");return 0;
  }
  if(status.dwCurrentState==SERVICE_STOPPED){
    require(observing&&status.dwProcessId==0);
    PackageServiceImage image(root+L"\\app\\resources\\codex-windows-sandbox-service.exe");
    require(image.read().empty());codexServiceReply("stopped");return 0;
  }
  if(restoration){
    // AppX can restore the service itself. An ordinary user may have SCM query
    // rights while RmGetList denies access to the protected WindowsApps image.
    // Use the fixed SCM/AppModel proof solely to observe that no start is due.
    // All effect paths and the final independent Desktop probe remain strict.
    verifyCurrentCodexServiceConfiguration(service.value,root);
    if(status.dwCurrentState==SERVICE_START_PENDING||status.dwCurrentState==SERVICE_STOP_PENDING){
      codexServiceReply("pending");return 0;
    }
    requireRegisteredRunningService(service.value,status);
    codexServiceReply("registered_running");return 0;
  }
  require(status.dwCurrentState==SERVICE_RUNNING&&status.dwProcessId>0);
  if(recovery&&!canRecoverPackageService(manager.value,L"CodexSandboxService.OpenAI.Codex",root,status.dwProcessId)){
    codexServiceReply("control_denied");return 0;
  }
  PackageServiceProcess process(status.dwProcessId,root+L"\\app\\resources\\codex-windows-sandbox-service.exe",
    L"CodexSandboxService.OpenAI.Codex");
  verifyCurrentCodexServiceConfiguration(service.value,root);
  const auto admission=codexServiceStatus(service.value);
  require(admission.dwCurrentState==SERVICE_RUNNING);
  if(recovery)require((admission.dwControlsAccepted&SERVICE_ACCEPT_STOP)!=0);
  process.verify(admission.dwProcessId);
  const auto generation=process.generation();
  if(observing){codexServiceReply("running",generation);return 0;}
  require(expected==generation&&(status.dwControlsAccepted&SERVICE_ACCEPT_STOP)!=0);
  requireCodexClientsStopped();
  verifyCurrentCodexServiceConfiguration(service.value,root);
  const auto fresh=codexServiceStatus(service.value);
  require(fresh.dwCurrentState==SERVICE_RUNNING);process.verify(fresh.dwProcessId);
  SERVICE_STATUS result{};
  require(ControlService(service.value,SERVICE_CONTROL_STOP,&result)!=FALSE);
  // No synchronization right is requested for the LocalSystem process. Join
  // the same original generation's OS absence with SCM and exact-file reads.
  process.waitForExit(service.value);
  status=codexServiceStatus(service.value);
  require(status.dwCurrentState==SERVICE_STOPPED&&status.dwProcessId==0);
  codexServiceReply("stopped");return 0;
}

// CreateProcessW expects a writable command line and the executable as a
// separate path. Quote the already parsed UTF-16 arguments with the same rules
// as the Windows argv parser, including backslashes before quotes and at EOF.
void appendBrowserArgument(std::wstring& command, std::wstring_view argument) {
  if (!command.empty()) command += L' ';
  command += L'"';
  size_t backslashes = 0;
  for (const wchar_t ch : argument) {
    if (ch == L'\\') { ++backslashes; continue; }
    command.append(backslashes * (ch == L'"' ? 2 : 1) + (ch == L'"'), L'\\');
    command += ch;
    backslashes = 0;
  }
  command.append(backslashes * 2, L'\\');
  command += L'"';
}

int launchInactiveVisualBrowser() {
  int count = 0;
  Local arguments{CommandLineToArgvW(GetCommandLineW(), &count)};
  require(arguments.value && count >= 3);
  const auto words = static_cast<wchar_t**>(arguments.value);
  std::wstring command;
  for (int i = 2; i < count; ++i) appendBrowserArgument(command, words[i]);

  // Give the Chromium process its initial presentation before any HWND
  // exists. SW_SHOWNOACTIVATE keeps the window paintable and click-activatable.
  // The proxy holds an exact process handle and mirrors Chromium's exit code.
  // A forced stop of the proxy also stops its own Chromium tree. Assign the
  // suspended process first so it cannot start helpers outside that ownership.
  Handle job(CreateJobObjectW(nullptr, nullptr));
  require(job.value);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  require(SetInformationJobObject(job.value, JobObjectExtendedLimitInformation,
    &limits, sizeof(limits)) != FALSE);
  STARTUPINFOW startup{};
  startup.cb = sizeof(startup);
  startup.dwFlags = STARTF_USESHOWWINDOW;
  startup.wShowWindow = SW_SHOWNOACTIVATE;
  PROCESS_INFORMATION child{};
  require(CreateProcessW(words[2], command.data(), nullptr, nullptr, FALSE,
    CREATE_SUSPENDED, nullptr, nullptr, &startup, &child) != FALSE);
  Handle process(child.hProcess), thread(child.hThread);
  if (!AssignProcessToJobObject(job.value, process.value) || ResumeThread(thread.value) == DWORD(-1)) {
    TerminateProcess(process.value, 1);
    WaitForSingleObject(process.value, INFINITE);
    return 1;
  }
  require(WaitForSingleObject(process.value, INFINITE) == WAIT_OBJECT_0);
  DWORD code = 0;
  require(GetExitCodeProcess(process.value, &code) != FALSE);
  return static_cast<int>(code);
}

int main(int argc, char* argv[]) {
  if (argc != 1) {
    if (argc >= 3 && std::string_view(argv[1]) == "--visual-browser-inactive") {
      try { return launchInactiveVisualBrowser(); }
      catch (...) { return 1; }
    }
    if(argc==3&&std::string_view(argv[1])=="--codex-package-staged"){
      try{return codexStagedPackage(argv[2]);}
      catch(...){try{codexServiceReply("unavailable");}catch(...){}return 1;}
    }
    if((argc==2&&(std::string_view(argv[1])=="--codex-service-inspect"||std::string_view(argv[1])=="--codex-service-start"
      ||std::string_view(argv[1])=="--codex-service-restore-status"||std::string_view(argv[1])=="--codex-service-recovery-inspect"))
      ||(argc==3&&std::string_view(argv[1])=="--codex-service-stop")){
      try{return codexService(std::string_view(argv[1]).substr(16),argc==3?std::string_view(argv[2]):std::string_view{});}
      catch(...){try{codexServiceReply("unavailable");}catch(...){}return 1;}
    }
    if (argc == 3 && std::string_view(argv[1]) == "--codex-desktop-close") {
      try { return closeCodexDesktop(argv[2]); }
      catch (...) { try { write("{\"schemaVersion\":1,\"state\":\"unavailable\",\"generation\":null}\n"); } catch (...) {} return 1; }
    }
    if (argc != 2) return 1;
    if (std::string_view(argv[1]) == "--codex-desktop-inspect") {
      try { return inspectCodexDesktop(); }
      catch (...) { try { write("{\"schemaVersion\":1,\"state\":\"unavailable\",\"generation\":null}\n"); } catch (...) {} return 1; }
    }
    if (std::string_view(argv[1]) == "--codex-package-path") {
      try { return codexPackagePath(); }
      catch (...) { try { write("{\"schemaVersion\":1,\"state\":\"unavailable\"}\n"); } catch (...) {} return 0; }
    }
    return 1;
  }
  try {
    // Readiness does not query the token, touch private state, change ACLs or
    // call DPAPI. Doctor closes stdin here, before the first operation.
    write("{\"ready\":true}\n");
    Text line;
    // Reserve the bound once so growth cannot leave old plaintext allocations.
    line.value.reserve(MaxLine);
    Bytes chunk(4096);
    for (;;) {
      DWORD count = 0;
      if (!ReadFile(GetStdHandle(STD_INPUT_HANDLE), chunk.value.data(),
          static_cast<DWORD>(chunk.value.size()), &count, nullptr)) {
        require(GetLastError() == ERROR_BROKEN_PIPE); break;
      }
      if (!count) break;
      for (DWORD i = 0; i < count; ++i) {
        char c = static_cast<char>(chunk.value[i]);
        if (c == '\n') {
          request(line.value);
          SecureZeroMemory(line.value.data(), line.value.size()); line.value.clear();
        } else {
          require(line.value.size() < MaxLine && c != '\r' && c != '\0');
          line.value.push_back(c);
        }
      }
      SecureZeroMemory(chunk.value.data(), chunk.value.size());
    }
    require(line.value.empty());
    return 0;
  } catch (...) { return 1; }
}
