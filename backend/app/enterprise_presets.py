"""Industry templates configure terminology and workflows, never security roles."""

PRESETS = {
    "hardware_service": {
        "name": "Hardware Sales & Service",
        "labels": {"ticket": "Ticket", "customer": "Customer", "site": "Service Location"},
        "modules": ["tickets", "serial_rma", "field_gps", "spares", "sales_crm"],
    },
    "textiles": {
        "name": "Garments & Textile Manufacturing",
        "labels": {"ticket": "Work Order", "customer": "Client", "site": "Floor"},
        "modules": ["floor_shifts", "batch_output", "overtime", "floor_attendance", "machine_maintenance"],
    },
    "hardware_manufacturing": {
        "name": "Hardware Manufacturing",
        "labels": {"ticket": "Breakdown Ticket", "customer": "Vendor", "site": "Shop Floor"},
        "modules": ["shift_rotations", "qc_logs", "production_logs", "machine_breakdown", "vendor_dispatch"],
    },
    "construction": {
        "name": "Construction & Infrastructure",
        "labels": {"ticket": "Site Issue", "customer": "Client", "site": "Site"},
        "modules": ["multi_site_gps", "selfie_attendance", "site_expenses", "contractors", "material_logs"],
    },
    "healthcare": {
        "name": "Hospital & Healthcare",
        "labels": {"ticket": "Biomedical Equipment Ticket", "customer": "Ward", "site": "Department"},
        "modules": ["rotational_shifts", "ward_roster", "biomedical_tickets", "duty_roster", "overduty"],
    },
}
