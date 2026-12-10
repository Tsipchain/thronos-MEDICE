def test_production_app_mounts_patient_and_hospital_auth_routes():
    import main

    routes = main.app.openapi()["paths"]
    assert "/register" in routes
    assert "/login" in routes
    assert "/hospital/staff/login" in routes
