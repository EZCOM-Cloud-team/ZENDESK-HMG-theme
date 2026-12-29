// Access Permission Request 폼 전용 처리. 로그인 사용자에게 이메일과 설명 기본값을 채운다.
// 비로그인 사용자에게 이 폼을 숨기는 처리는 hidden-request-forms.js가 전담한다.
// 로그인 여부는 new_request_page.hbs가 이 스크립트 태그의 data-signed-in 속성으로 넘겨준다.
;(function () {
  const script = document.currentScript
  const isLoggedIn = !!script && script.dataset.signedIn === "true"
  const EMAIL_FIELD_ID = 26522937033756
  const FORM_ID = "26443122488476"
  const DESC_EDITABLE_SELECTOR =
    '.request_description .ck-editor__editable_inline[contenteditable="true"]'
  const RETRY_INTERVAL_MS = 200
  const MAX_ATTEMPTS = 10

  const DESC_KO = `<p><strong>이름 및 신청 사유, 소속을 작성해주세요</strong></p><ul><li>이름: 김현대</li><li>신청 사유: CCI VOC 운영, 권역 담당자</li><li>소속: 고객센터</li></ul>`
  const DESC_EN = `<p><strong>Enter your name, reason for request, and department/affiliation</strong></p><ul><li>Name: Hyundai Kim</li><li>Purpose: Service Operation</li><li>Affiliation: Customer Contact Center</li></ul>`

  const isPermissionRequestForm = () =>
    new URLSearchParams(window.location.search).get("ticket_form_id") ===
    FORM_ID

  const getCurrentUserInfo = async () => {
    const req = await fetch("/api/v2/users/me")
    const res = await req.json()
    return res?.user || {}
  }

  // 이미 값이 있으면 건드리지 않는다.
  const setEmailFieldValue = (value) => {
    const targetField = document.querySelector(
      `#request_custom_fields_${EMAIL_FIELD_ID}`,
    )
    if (targetField && !targetField.value) targetField.value = value
  }

  // setData가 되는 CKEditor 인스턴스를 우선 쓰고, 못 찾으면 paste 이벤트로 넣는다.
  const writeDescription = (editable, html) => {
    const ckInstance = editable.ckeditorInstance
    if (ckInstance) {
      ckInstance.setData(html)
      return
    }
    editable.focus()
    const dt = new DataTransfer()
    dt.setData("text/html", html)
    dt.setData("text/plain", "")
    editable.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      }),
    )
    editable.blur()
  }

  // CKEditor는 DOMContentLoaded 이후에 뜨므로 에디터가 생길 때까지 재시도한다.
  const setDescriptionDefault = (html) => {
    let attempts = 0

    const trySet = () => {
      const editable = document.querySelector(DESC_EDITABLE_SELECTOR)
      if (!editable) return false
      if (editable.textContent.trim()) return true
      writeDescription(editable, html)
      return Boolean(editable.textContent.trim())
    }

    const retry = () => {
      if (!trySet() && ++attempts < MAX_ATTEMPTS)
        setTimeout(retry, RETRY_INTERVAL_MS)
    }
    retry()
  }

  // 브랜드별 활성 권역만 Request Permission Type 옵션에 보여준다.
  // 정책은 Custom Object brand_region_config 에서 읽고, 옵션 값(ticket_read__eu)의 "__" 뒤 조각을 권역으로 본다.
  // 적용 브랜드는 폼의 Brand 필드 값, 비어 있으면 서브도메인이다.
  const PERMISSION_TYPE_FIELD_ID = 26443120597916
  const REGION_POLICY_API =
    "/api/v2/custom_objects/brand_region_config/records?page[size]=100"
  const BRAND_SUFFIX = "-cci"
  const BRAND_FIELD_SELECTOR = ".request_custom_fields_31431836515868"

  const normalize = (v) =>
    String(v ?? "")
      .trim()
      .toLowerCase()
      .replace(new RegExp(`${BRAND_SUFFIX}$`), "")

  const subdomainBrandKey = () => normalize(window.location.hostname.split(".")[0])

  const buildPolicies = (records) => {
    const policies = new Map()
    records.forEach((record) => {
      const f = record.custom_object_fields || {}
      const brand = normalize(f.active_brand || f.active_brand_subdomain)
      if (!brand) return
      if (!policies.has(brand)) {
        policies.set(brand, { regions: new Set(), ids: new Set([brand]) })
      }
      const policy = policies.get(brand)
      String(f.active_region || "")
        .split(",")
        .map(normalize)
        .filter(Boolean)
        .forEach((r) => policy.regions.add(r))
      ;[f.active_brand_id, f.active_brand, f.active_brand_subdomain]
        .map(normalize)
        .filter(Boolean)
        .forEach((id) => policy.ids.add(id))
    })
    return policies
  }

  const fetchPolicies = async () => {
    const res = await fetch(REGION_POLICY_API, {
      headers: { Accept: "application/json" },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return buildPolicies(data.custom_object_records || [])
  }

  const findBrandContainer = () => {
    if (BRAND_FIELD_SELECTOR) return document.querySelector(BRAND_FIELD_SELECTOR)
    const form = document.getElementById("new_request") || document
    for (const label of form.querySelectorAll("label")) {
      const text = label.textContent.trim()
      if (text.length > 30 || !/브랜드|brand/i.test(text)) continue
      const container = label.closest(".form-field") || label.parentElement
      if (
        container &&
        !container.querySelector(`#request_custom_fields_${PERMISSION_TYPE_FIELD_ID}`)
      )
        return container
    }
    return null
  }

  // 값(hidden input/select)이 있으면 그것만 쓰고, 컨트롤이 없을 때만 보이는 텍스트를 쓴다.
  // 값과 텍스트를 섞으면 갱신 시점 차이로 이전 브랜드가 함께 잡힐 수 있다.
  const readSelectedBrandCandidates = () => {
    const container = findBrandContainer()
    if (!container) return []
    const values = []
    container.querySelectorAll("select").forEach((sel) => {
      if (sel.value) values.push(sel.value)
    })
    container
      .querySelectorAll('input:not([type="checkbox"]):not([type="radio"])')
      .forEach((input) => input.value && values.push(input.value))
    container
      .querySelectorAll('input[type="radio"]:checked, input[type="checkbox"]:checked')
      .forEach((input) => values.push(input.value))
    const hasControl = container.querySelector("select, input")
    const picked = values.length
      ? values
      : hasControl
        ? []
        : [container.querySelector(".nesty-input")?.textContent]
    return picked.map(normalize).filter((v) => v && v !== "-")
  }

  // 선택 없음은 서브도메인 브랜드, 정책에 없는 브랜드는 null(전체 노출)
  const resolveBrandKey = (policies) => {
    const selected = readSelectedBrandCandidates()
    if (!selected.length) return subdomainBrandKey()
    for (const [brand, policy] of policies) {
      if (selected.some((v) => policy.ids.has(v))) return brand
    }
    return null
  }

  const getPermissionMenu = () =>
    document
      .getElementById(`request_custom_fields_${PERMISSION_TYPE_FIELD_ID}`)
      ?.closest(".hc-multiselect")
      ?.querySelector(".hc-multiselect-menu")

  const isLeafCheckbox = (li) =>
    !li.hasAttribute("data-back") &&
    li.querySelector('input[type="checkbox"][value]:not([value=""]):not([disabled])')

  // 값에 "__"가 없는 옵션(etc 등)은 권역과 무관하므로 항상 보여준다.
  const filterLeafOptions = (allowedRegions) => {
    const menu = getPermissionMenu()
    if (!menu) return
    menu.querySelectorAll('li[role="menuitemcheckbox"]').forEach((li) => {
      const checkbox = isLeafCheckbox(li)
      if (!checkbox) return
      const hasRegion = checkbox.value.includes("__")
      const region = normalize(checkbox.value.split("__").pop())
      li.style.display =
        allowedRegions && hasRegion && !allowedRegions.has(region) ? "none" : ""
    })
  }

  // 위젯 내부 상태와 어긋나지 않도록 DOM을 직접 지우지 않고, 칩의 delete 키 입력을 흉내 낸다.
  const resetPermissionSelection = () => {
    const field = document.getElementById(
      `request_custom_fields_${PERMISSION_TYPE_FIELD_ID}`,
    )
    if (!field) return
    const chips = () => [...field.querySelectorAll('li[role="option"]')]
    for (let guard = 0; chips().length && guard < 50; guard++) {
      const before = chips().length
      const chip = chips()[0]
      chip.focus()
      chip.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Delete",
          code: "Delete",
          keyCode: 46,
          which: 46,
          bubbles: true,
          cancelable: true,
        }),
      )
      if (chips().length < before) continue
      chip.querySelector("span[aria-label]")?.click()
      if (chips().length >= before) break
    }
  }

  // 원본은 new_request_page.hbs의 #region-guide-source(동적 콘텐츠). 줄바꿈은 pre-line 으로 살린다.
  const renderRegionGuide = (brand) => {
    const field = document.getElementById(
      `request_custom_fields_${PERMISSION_TYPE_FIELD_ID}`,
    )
    const container = field?.closest(".form-field")
    if (!container) return
    let guide = document.getElementById("region-guide")
    if (!guide) {
      guide = document.createElement("div")
      guide.id = "region-guide"
      guide.style.cssText =
        "white-space:pre-line;margin-top:.75rem;padding:.75rem 1rem;font-size:.875rem;background:#f5f5f5;border-radius:4px"
      container.appendChild(guide)
    }
    const source = brand
      ? document.querySelector(`#region-guide-source [data-brand="${brand}"]`)
      : null
    let text = source?.textContent.trim() || ""
    // 해당 언어 변형이 없으면 {{dc}}가 키가 들어간 오류 문구를 내보내므로 숨긴다.
    if (text.includes("hmg_region_guide_")) text = ""
    // 감시 중인 폼 안이라, 같은 내용을 다시 쓰면 감시가 반복된다.
    if (guide.textContent !== text) guide.textContent = text
    guide.hidden = !text
  }

  const setupRegionOptionFilter = async () => {
    let policies
    try {
      policies = await fetchPolicies()
    } catch (e) {
      // 조회 실패 시 모든 옵션을 그대로 둔다.
      console.warn("[access-permission-request] 권역 정책 조회 실패", e)
      return
    }
    if (!policies.size) return

    let currentBrand
    let scheduled = false
    const refresh = () => {
      scheduled = false
      const brand = resolveBrandKey(policies)
      if (currentBrand !== undefined && brand !== currentBrand) {
        resetPermissionSelection()
      }
      currentBrand = brand
      const regions = policies.get(brand)?.regions
      filterLeafOptions(regions)
      renderRegionGuide(brand)
    }
    // 프레임당 한 번만 처리한다. style 변경은 감시 대상이 아니라 반복되지 않는다.
    const schedule = () => {
      if (scheduled) return
      scheduled = true
      requestAnimationFrame(refresh)
    }

    const root = document.getElementById("new_request") || document.body
    new MutationObserver(schedule).observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
    })
    root.addEventListener("change", schedule, true)
    root.addEventListener("input", schedule, true)
    refresh()
  }

  document.addEventListener("DOMContentLoaded", async () => {
    if (!isLoggedIn || !isPermissionRequestForm()) return

    // [테스트 on/off] 이 한 줄을 주석 처리하면 브랜드별 권역 필터가 꺼진다.
    setupRegionOptionFilter()

    const isKorean = /^\/hc\/ko(\/|$)/.test(window.location.pathname)
    setDescriptionDefault(isKorean ? DESC_KO : DESC_EN)

    const user = await getCurrentUserInfo()
    setEmailFieldValue(user?.email || "")
  })
})()
